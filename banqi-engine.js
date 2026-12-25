/* 暗棋 banqi-engine.js — 規則與電腦（瀏覽器、背景執行緒、Node 測試共用同一份）
   棋子：0 空格、1～7 紅（兵炮傌俥相仕帥）、8～14 黑（卒包馬車象士將）、15 還沒翻。
   棋盤 32 格 = 8 列 × 4 欄，第 i 格在第 i>>2 列、第 i&3 欄；畫面橫放時只是轉過來畫。
   電腦只拿得到畫面上看得到的盤面（viewCells），不知道暗棋底下是什麼。 */
(function (root) {
  'use strict';
  var HID = 15, QUIET_MAX = 50;
  var NAMES = ['', '兵', '炮', '傌', '俥', '相', '仕', '帥', '卒', '包', '馬', '車', '象', '士', '將'];
  var COUNT = [0, 5, 2, 2, 2, 2, 2, 1];
  function colorOf(p) { return p < 8 ? 0 : 1; }
  function rankOf(p) { return p > 7 ? p - 7 : p; }
  /* 相鄰吃子：大吃小、一樣大可以互吃；兵卒能吃將帥，將帥不能吃兵卒；炮不能吃隔壁；兵卒吃不到炮 */
  function beats(a, b) {
    if (a === 2) return false;
    if (a === 1) return b === 1 || b === 7;
    if (a === 7) return b !== 1;
    return a >= b;
  }
  var CAP = []; // CAP[a*16+b]：棋子 a 能不能吃相鄰的 b
  for (var a0 = 0; a0 < 16; a0++) for (var b0 = 0; b0 < 16; b0++)
    CAP[a0 * 16 + b0] = a0 > 0 && a0 < 15 && b0 > 0 && b0 < 15 && colorOf(a0) !== colorOf(b0) && beats(rankOf(a0), rankOf(b0)) ? 1 : 0;
  var NEAR = [], RAYS = [], DIST = [];
  for (var i0 = 0; i0 < 32; i0++) {
    NEAR[i0] = []; RAYS[i0] = [];
    [[-1, 0], [1, 0], [0, -1], [0, 1]].forEach(function (d) {
      var r = (i0 >> 2) + d[0], c = (i0 & 3) + d[1], ray = [];
      while (r >= 0 && r < 8 && c >= 0 && c < 4) { ray.push(r * 4 + c); r += d[0]; c += d[1]; }
      if (ray.length) NEAR[i0].push(ray[0]);
      if (ray.length > 1) RAYS[i0].push(ray);
    });
    for (var j0 = 0; j0 < 32; j0++) DIST[i0 * 32 + j0] = Math.abs((i0 >> 2) - (j0 >> 2)) + Math.abs((i0 & 3) - (j0 & 3));
  }

  /* 某一格的棋子可以去哪裡（不含翻棋） */
  function targets(cells, from) {
    var p = cells[from], out = [];
    if (!p || p === HID) return out;
    NEAR[from].forEach(function (t) { if (!cells[t] || CAP[p * 16 + cells[t]]) out.push(t); });
    if (rankOf(p) === 2) RAYS[from].forEach(function (ray) { // 炮：隔一顆（翻了沒翻都可以）吃任何翻開的敵人
      for (var k = 0, seen = 0; k < ray.length; k++) {
        var q = cells[ray[k]];
        if (!q) continue;
        if (++seen === 2) { if (q !== HID && colorOf(q) !== colorOf(p)) out.push(ray[k]); break; }
      }
    });
    return out;
  }
  function allMoves(cells, color) {
    var out = [];
    for (var i = 0; i < 32; i++) if (cells[i] && cells[i] !== HID && colorOf(cells[i]) === color)
      targets(cells, i).forEach(function (t) { out.push([i, t]); });
    return out;
  }

  /* ---------- 一局棋 ---------- */
  function deal(rng) {
    var a = [], i, j, t;
    for (var r = 1; r <= 7; r++) for (i = 0; i < COUNT[r]; i++) a.push(r, r + 7);
    for (i = 31; i > 0; i--) { j = Math.floor(rng() * (i + 1)); t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }
  /* chain：可連吃。吃到子之後同一顆還能再吃就輪到自己接著吃（run 記是哪一格），也可以 {stop:1} 停手 */
  function newGame(first, rng, chain) {
    var g = { chain: !!chain, run: -1, board: deal(rng || Math.random), up: [], turn: first ? 1 : 0, first: first ? 1 : 0, colors: null, quiet: 0, ply: 0, dead: [], last: null, over: null, seen: [] };
    for (var i = 0; i < 32; i++) g.up.push(0);
    return g;
  }
  function viewCells(g) { return g.board.map(function (p, i) { return p && !g.up[i] ? HID : p; }); }
  function capsFrom(cells, from) { return targets(cells, from).filter(function (t) { return cells[t]; }); }
  function aliveOf(g, color) { return 16 - g.dead.filter(function (p) { return colorOf(p) === color; }).length; }
  /* 走一步：{f:翻哪格} 或 {a:從哪格,b:到哪格}。不合規則就回傳 false，什麼都不變 */
  function play(g, seat, m) {
    if (g.over || seat !== g.turn || !m) return false;
    var cells = viewCells(g), key = cells.join() + '|' + g.turn;
    if (m.stop) {
      if (g.run < 0) return false;
      g.run = -1; g.turn = 1 - seat; endCheck(g, seat); return true;
    }
    if (g.run >= 0 && (m.f != null || m.a !== g.run || !cells[m.b])) return false; // 連吃中只能用同一顆繼續吃
    if (m.f != null) {
      if (!(m.f >= 0 && m.f < 32) || cells[m.f] !== HID) return false;
      g.up[m.f] = 1;
      var p = g.board[m.f];
      if (!g.colors) g.colors = seat === 0 ? [colorOf(p), 1 - colorOf(p)] : [1 - colorOf(p), colorOf(p)];
      g.last = { f: m.f, p: p, by: seat }; g.quiet = 0; g.seen = [];
    } else {
      if (!g.colors || !(m.a >= 0 && m.a < 32) || !cells[m.a] || cells[m.a] === HID || colorOf(cells[m.a]) !== g.colors[seat] ||
        targets(cells, m.a).indexOf(m.b) < 0) return false;
      var cap = g.board[m.b];
      g.last = { a: m.a, b: m.b, p: g.board[m.a], cap: cap || 0, by: seat };
      g.board[m.b] = g.board[m.a]; g.up[m.b] = 1; g.board[m.a] = 0; g.up[m.a] = 0;
      if (cap) { g.dead.push(cap); g.quiet = 0; g.seen = []; } else { g.quiet++; g.seen.push(key); }
    }
    g.ply++; g.run = -1;
    if (g.chain && g.last.cap && aliveOf(g, 1 - g.colors[seat]) && capsFrom(viewCells(g), m.b).length) { g.run = m.b; return true; }
    g.turn = 1 - seat; endCheck(g, seat);
    return true;
  }
  function endCheck(g, seat) {
    if (g.colors && !aliveOf(g, g.colors[g.turn])) g.over = { winner: seat, why: 'all' };
    else if (g.quiet >= QUIET_MAX) g.over = { winner: -1, why: 'quiet' };
    else {
      var now = viewCells(g);
      if (now.indexOf(HID) < 0 && !allMoves(now, g.colors[g.turn]).length) g.over = { winner: seat, why: 'stuck' };
    }
  }
  /* 以前「可連吃」存下來的局改成一般玩法接著下（畫面已經不能選連吃） */
  function plain(g) {
    if (g.run >= 0 && !g.over) play(g, g.turn, { stop: 1 });
    g.chain = false; g.run = -1; return g;
  }
  function resign(g, seat, why) {
    if (g.over) return false;
    g.over = { winner: 1 - seat, why: why || 'resign' }; return true;
  }
  /* 送給畫面、客人、電腦的資料：沒翻開的棋一律只寫 15 */
  function view(g) {
    return { chain: g.chain, run: g.run, cells: viewCells(g), turn: g.turn, first: g.first, colors: g.colors, quiet: g.quiet, ply: g.ply, dead: g.dead.slice(),
      last: g.last, over: g.over, seen: g.seen };
  }
  /* 還沒翻開的棋剩哪些（算得出來的公開資訊）：回傳 15 格的張數 */
  function hiddenCounts(cells, dead) {
    var n = [0];
    for (var r = 1; r <= 7; r++) { n[r] = COUNT[r]; n[r + 7] = COUNT[r]; }
    dead.forEach(function (p) { n[p]--; });
    cells.forEach(function (p) { if (p && p !== HID) n[p]--; });
    return n;
  }

  /* ---------- 電腦 ----------
     往下想好幾步（alpha-beta，時間到就用目前想好的），翻棋用「剩下的棋各有多少機會」算平均。 */
  var WIN = 100000, INF = 1e9;
  var seedZ = 20261225;
  function z32() { seedZ = Math.imul(seedZ ^ seedZ >>> 15, 0x2c1b3c6d) + 0x6D2B79F5 | 0; var t = seedZ ^ seedZ >>> 12; t = Math.imul(t, 0x297a2d39); return t ^ t >>> 15; }
  var Z1 = new Int32Array(512), Z2 = new Int32Array(512);
  for (var z = 0; z < 512; z++) { Z1[z] = z32(); Z2[z] = z32(); }
  var S1 = z32(), S2 = z32();
  var TT = 1 << 18, ttKey = null, ttKey1, ttVal, ttInfo, ttMove;
  var LEVELS = { easy: { depth: 1, ms: 60, noise: 140 }, normal: { depth: 3, ms: 300, noise: 12 }, hard: { depth: 40, ms: 1300, noise: 0 } };
  function normLevel(l) { return LEVELS[l] ? l : 'hard'; }

  function choose(v, seat, opt) {
    opt = opt || {};
    var L = LEVELS[normLevel(opt.level)], maxDepth = opt.depth || L.depth, noise = L.noise;
    var rng = opt.rng || Math.random, clock = Date.now, stopAt = clock() + (opt.ms || L.ms);
    var B = new Int8Array(v.cells), flips = [], i, nodes = 0;
    for (i = 0; i < 32; i++) if (B[i] === HID) flips.push(i);
    if (!v.colors) return { f: flips[Math.floor(rng() * flips.length)] };
    var me = v.colors[seat], unseen = hiddenCounts(v.cells, v.dead), hidden = flips.length;
    var alive = [16, 16], num = new Int8Array(16), VAL = new Int32Array(16);
    for (i = 1; i < 15; i++) num[i] = COUNT[rankOf(i)];
    v.dead.forEach(function (p) { alive[colorOf(p)]--; num[p]--; });
    if (!ttKey) { ttKey = new Int32Array(TT); ttKey1 = new Int32Array(TT); ttVal = new Int32Array(TT); ttInfo = new Int32Array(TT); ttMove = new Int32Array(TT); }
    else ttInfo.fill(0);
    var h1 = 0, h2 = 0, H1 = new Int32Array(128), H2 = new Int32Array(128), old = {};
    function hashOf(cells, side) {
      var a = side ? S1 : 0, b = side ? S2 : 0;
      for (var k = 0; k < 32; k++) if (cells[k]) { a ^= Z1[k * 16 + cells[k]]; b ^= Z2[k * 16 + cells[k]]; }
      return [a, b];
    }
    (v.seen || []).forEach(function (s) {
      var q = s.split('|'), side = v.colors[Number(q[1])], h = hashOf(q[0].split(',').map(Number), side);
      old[h[0] + ',' + h[1]] = 1;
    });
    var hasOld = Object.keys(old).length > 0;

    /* 棋子的價值看對方還剩什麼：剋得到自己的越少越值錢 */
    function values() {
      for (var c = 0; c < 2; c++) {
        var o = c * 7, e = 7 - o;
        VAL[o + 7] = 620 + (5 - num[e + 1]) * 70;
        VAL[o + 6] = 430 + (num[e + 7] ? 0 : 130);
        VAL[o + 5] = 230 + (num[e + 7] + num[e + 6] ? 0 : 150);
        VAL[o + 4] = 130 + (num[e + 7] + num[e + 6] + num[e + 5] ? 0 : 140);
        VAL[o + 3] = 85 + (num[e + 7] + num[e + 6] + num[e + 5] + num[e + 4] ? 0 : 120);
        VAL[o + 2] = 240;
        VAL[o + 1] = 45 + (num[e + 7] ? [0, 190, 100, 60, 40, 25][num[o + 1]] : 0);
      }
    }
    var PL = [new Int8Array(16), new Int8Array(16)];
    function evaluate(side) {
      values();
      var s = [0, 0], n0 = 0, n1 = 0, k, m, p, q, c, base = 0;
      for (k = 1; k < 8; k++) base += num[k] * VAL[k] - num[k + 7] * VAL[k + 7];
      for (k = 0; k < 32; k++) { p = B[k]; if (p && p !== HID) { if (p < 8) PL[0][n0++] = k; else PL[1][n1++] = k; } }
      var late = hidden < 8 ? 2 : 1;
      for (k = 0; k < n0; k++) for (m = 0; m < n1; m++) {
        var ia = PL[0][k], ib = PL[1][m], d = DIST[ia * 32 + ib]; p = B[ia]; q = B[ib];
        var ab = CAP[p * 16 + q], ba = CAP[q * 16 + p];
        // 靠近吃得到的、遠離會吃自己的
        if (ab && !ba) s[0] += (10 - d) * (VAL[q] >> 6) * late + (10 - d);
        else if (ba && !ab) s[1] += (10 - d) * (VAL[p] >> 6) * late + (10 - d);
      }
      c = base + (s[0] - s[1]);
      // 領先的人把棋換少比較好收
      if (base > 150) c += (32 - alive[0] - alive[1]) * 4; else if (base < -150) c -= (32 - alive[0] - alive[1]) * 4;
      return side ? -c : c;
    }
    function gen(side, capsOnly, list) {
      var n = 0, lo = side * 7 + 1, hi = lo + 6;
      for (var f = 0; f < 32; f++) {
        var p = B[f]; if (p < lo || p > hi) continue;
        var nb = NEAR[f], k;
        for (k = 0; k < nb.length; k++) {
          var q = B[nb[k]];
          if (q ? CAP[p * 16 + q] : !capsOnly) list[n++] = (q ? 5000 + VAL[q] * 8 - (VAL[p] >> 3) : 0) * 1024 + f * 32 + nb[k];
        }
        if (p === lo + 1) { var rs = RAYS[f];
          for (k = 0; k < rs.length; k++) for (var ray = rs[k], x = 0, seen = 0; x < ray.length; x++) {
            var t = B[ray[x]]; if (!t) continue;
            if (++seen === 2) { if (t !== HID && (t < 8 ? 0 : 1) !== side) list[n++] = (5000 + VAL[t] * 8 - 30) * 1024 + f * 32 + ray[x]; break; }
          } }
      }
      list.length = n; return n;
    }
    function sortMoves(list, best) {
      for (var k = 0; k < list.length; k++) if ((list[k] & 1023) === best) list[k] = 9e6 * 1024 + best;
      if (list.length > 1) list.sort(function (x, y) { return y - x; });
    }
    function make(f, t) {
      var p = B[f], c = B[t];
      B[f] = 0; B[t] = p;
      h1 ^= Z1[f * 16 + p] ^ Z1[t * 16 + p] ^ S1; h2 ^= Z2[f * 16 + p] ^ Z2[t * 16 + p] ^ S2;
      if (c) { h1 ^= Z1[t * 16 + c]; h2 ^= Z2[t * 16 + c]; alive[c < 8 ? 0 : 1]--; num[c]--; }
      return c;
    }
    function unmake(f, t, c) {
      var p = B[t];
      B[f] = p; B[t] = c;
      h1 ^= Z1[f * 16 + p] ^ Z1[t * 16 + p] ^ S1; h2 ^= Z2[f * 16 + p] ^ Z2[t * 16 + p] ^ S2;
      if (c) { h1 ^= Z1[t * 16 + c]; h2 ^= Z2[t * 16 + c]; alive[c < 8 ? 0 : 1]++; num[c]++; }
    }
    function tick() { if ((++nodes & 511) === 0 && clock() > stopAt) throw stop; }
    var stop = { stop: 1 }, listsQ = [], lists = [];
    for (i = 0; i < 130; i++) { listsQ.push([]); lists.push([]); }
    function quies(side, alpha, beta, ply, qd) {
      tick();
      if (!alive[side]) return ply - WIN;
      var s = evaluate(side);
      if (s >= beta || qd > 7 || ply > 120) return s;
      if (s > alpha) alpha = s;
      var list = listsQ[ply]; gen(side, true, list); sortMoves(list, -1);
      for (var k = 0; k < list.length; k++) {
        var f = list[k] >> 5 & 31, t = list[k] & 31, c = make(f, t);
        var x = after(side, t, 0, alpha, beta, ply + 1, qd + 1);
        unmake(f, t, c);
        if (x > s) { s = x; if (x > alpha) { alpha = x; if (x >= beta) return x; } }
      }
      return s;
    }
    function capList(side, t) {
      var out = [], p = B[t], nb = NEAR[t], k;
      for (k = 0; k < nb.length; k++) if (B[nb[k]] && CAP[p * 16 + B[nb[k]]]) out.push(nb[k]);
      if (p === side * 7 + 2) out = targets(B, t).filter(function (x) { return B[x]; });
      return out;
    }
    /* 剛吃到子（已經走完、輪到對方）：可連吃時，停手和繼續吃選比較好的。qd>=0 表示只算吃子 */
    function after(side, t, depth, alpha, beta, ply, qd) {
      var x = qd >= 0 ? -quies(1 - side, -beta, -alpha, ply, qd) : -search(1 - side, depth, -beta, -alpha, ply, 0, ply, false);
      if (!v.chain || x >= beta) return x;
      var more = capList(side, t);
      for (var k = 0; k < more.length && x < beta; k++) {
        h1 ^= S1; h2 ^= S2;
        var c = make(t, more[k]), y = after(side, more[k], depth, x > alpha ? x : alpha, beta, ply, qd);
        unmake(t, more[k], c);
        h1 ^= S1; h2 ^= S2;
        if (y > x) x = y;
      }
      return x;
    }
    /* since：從第幾步開始才可能重複；passed：上一步是「在別處翻棋」（用跳過一手代表） */
    function search(side, depth, alpha, beta, ply, quiet, since, passed) {
      tick();
      if (!alive[side]) return ply - WIN;
      if (quiet >= QUIET_MAX) return 0;
      if (ply > 0) {
        for (var r = ply - 2; r >= since; r -= 2) if (H1[r] === h1 && H2[r] === h2) return 0;
        if (hasOld && since === 0 && old[h1 + ',' + h2]) return 0;
      }
      if (depth <= 0 || ply > 100) return quies(side, alpha, beta, ply, 0);
      H1[ply] = h1; H2[ply] = h2;
      var slot = h1 & TT - 1, tm = -1, near50 = quiet + depth >= QUIET_MAX;
      if (ttInfo[slot] && ttKey[slot] === h2 && ttKey1[slot] === h1) {
        tm = ttMove[slot];
        var fl = ttInfo[slot] & 3, tv = ttVal[slot];
        if (ply > 0 && !passed && !near50 && ttInfo[slot] >> 2 >= depth && Math.abs(tv) < WIN - 500 &&
          (fl === 3 || (fl === 1 && tv >= beta) || (fl === 2 && tv <= alpha))) return tv;
      }
      var list = lists[ply], a0 = alpha, best = -INF, bm = -1, x;
      values(); gen(side, false, list); sortMoves(list, tm);
      if (!list.length && !hidden) return ply - WIN;
      for (var k = 0; k < list.length; k++) {
        var f = list[k] >> 5 & 31, t = list[k] & 31, c = make(f, t);
        if (c && v.chain) x = after(side, t, depth - 1, alpha, beta, ply + 1, -1);
        else if (k === 0) x = -search(1 - side, depth - 1, -beta, -alpha, ply + 1, c ? 0 : quiet + 1, c ? ply + 1 : since, false);
        else {
          x = -search(1 - side, depth - 1, -alpha - 1, -alpha, ply + 1, c ? 0 : quiet + 1, c ? ply + 1 : since, false);
          if (x > alpha && x < beta) x = -search(1 - side, depth - 1, -beta, -alpha, ply + 1, c ? 0 : quiet + 1, c ? ply + 1 : since, false);
        }
        unmake(f, t, c);
        if (x > best) { best = x; bm = f * 32 + t; if (x > alpha) { alpha = x; if (x >= beta) break; } }
      }
      if (hidden && best < beta) {
        if (passed) { if (!list.length) best = evaluate(side); }
        else {
          h1 ^= S1; h2 ^= S2;
          x = -search(1 - side, depth - 1, -beta, -alpha, ply + 1, 0, ply + 1, true);
          h1 ^= S1; h2 ^= S2;
          if (x > best) { best = x; bm = -1; }
        }
      }
      if (!passed) { ttKey[slot] = h2; ttKey1[slot] = h1; ttVal[slot] = best; ttMove[slot] = bm;
        ttInfo[slot] = depth << 2 | (best >= beta ? 1 : best <= a0 ? 2 : 3); }
      return best;
    }
    /* 翻這一格：每一種可能的棋都想一遍，照機率平均 */
    function flipValue(f, depth) {
      var sum = 0;
      hidden--;
      for (var p = 1; p < 15; p++) if (unseen[p]) {
        B[f] = p;
        var d1 = Z1[f * 16 + HID] ^ Z1[f * 16 + p] ^ S1, d2 = Z2[f * 16 + HID] ^ Z2[f * 16 + p] ^ S2;
        h1 ^= d1; h2 ^= d2;
        sum += unseen[p] * -search(1 - me, depth - 1, -INF, INF, 1, 0, 1, false);
        h1 ^= d1; h2 ^= d2;
      }
      B[f] = HID; hidden++;
      return sum / flips.length;
    }

    var list = [], cand = [], h = hashOf(v.cells, me), done = 0;
    h1 = h[0]; h2 = h[1];
    values(); gen(me, false, list); sortMoves(list, -1);
    list.forEach(function (m) { cand.push({ a: m >> 5 & 31, b: m & 31, s: 0, n: (rng() - 0.5) * noise }); });
    flips.forEach(function (f) { cand.push({ f: f, s: 0, n: (rng() - 0.5) * noise + rng() }); });
    if (v.run >= 0) { // 連吃到一半：同一顆接著吃，或停手
      cand = cand.filter(function (c) { return c.a === v.run && B[c.b]; });
      cand.push({ stop: 1, s: 0, n: 0 });
    }
    if (hidden) cand.forEach(function (c) { if (c.a != null && !B[c.b]) c.n -= v.quiet * 3; }); // 還有暗棋時不要一直繞圈，拖久了就去翻棋
    if (cand.length < 2) return pack(cand[0], 0);
    var save = B.slice(), saveNum = num.slice(), saveHidden = hidden;
    H1[0] = h1; H2[0] = h2;
    for (var depth = 1; depth <= maxDepth; depth++) {
      var got = [], top = -INF, finished = true;
      try {
        for (i = 0; i < cand.length; i++) {
          var c = cand[i], x;
          if (c.f != null) x = flipValue(c.f, depth);
          else if (c.stop) { h1 ^= S1; h2 ^= S2; x = -search(1 - me, depth - 1, -INF, INF, 1, 0, 1, false); h1 ^= S1; h2 ^= S2; }
          else {
            var cap = make(c.a, c.b), lim = noise || !got.length ? -INF : top - 1;
            x = cap ? after(me, c.b, depth - 1, lim, INF, 1, -1) : -search(1 - me, depth - 1, -INF, -lim, 1, v.quiet + 1, 0, false);
            unmake(c.a, c.b, cap);
          }
          got.push({ c: c, s: x }); if (x > top) top = x;
        }
      } catch (e) {
        if (e !== stop) throw e;
        finished = false; B.set(save); num.set(saveNum); hidden = saveHidden; h1 = h[0]; h2 = h[1];
        alive = [16, 16]; v.dead.forEach(function (p) { alive[colorOf(p)]--; });
      }
      if (!finished && depth > 1) { // 這一層沒想完：前面最好的那幾步已經重想過，有更好的才換
        if (got.length > 1) { got.forEach(function (g) { g.c.s = g.s; }); cand = got.map(function (g) { return g.c; }); order(); }
        break;
      }
      got.forEach(function (g) { g.c.s = g.s; });
      if (!finished) { cand = got.length ? got.map(function (g) { return g.c; }) : cand; order(); break; }
      order(); done = depth;
      if (cand.length > 12 && depth >= 2) { // 翻棋很花時間，越後面只留比較好的幾格
        var left = 8; cand = cand.filter(function (q) { return q.f == null || left-- > 0; });
      }
      if (Math.abs(cand[0].s) > WIN - 500) break;
      if (clock() > stopAt - (opt.ms || L.ms) * 0.45) break;
    }
    function order() { cand.sort(function (p, q) { return q.s + q.n - p.s - p.n; }); }
    function pack(c, d) { var m = c.stop ? { stop: 1 } : c.f != null ? { f: c.f } : { a: c.a, b: c.b }; if (opt.info) { m.score = c.s; m.depth = d; m.nodes = nodes; } return m; }
    return pack(cand[0], done);
  }

  var api = { HID: HID, QUIET_MAX: QUIET_MAX, NAMES: NAMES, COUNT: COUNT, LEVELS: LEVELS, colorOf: colorOf, rankOf: rankOf, beats: beats, targets: targets, allMoves: allMoves,
    capsFrom: capsFrom, newGame: newGame, play: play, resign: resign, plain: plain, view: view, viewCells: viewCells, aliveOf: aliveOf, hiddenCounts: hiddenCounts, choose: choose, normLevel: normLevel };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BanqiEngine = api;
  /* 當背景執行緒用：電腦想棋時畫面不會卡 */
  if (typeof document === 'undefined' && typeof importScripts === 'function')
    root.onmessage = function (e) { root.postMessage({ id: e.data.id, move: choose(e.data.view, e.data.seat, { level: e.data.level }) }); };
})(typeof self !== 'undefined' ? self : this);
