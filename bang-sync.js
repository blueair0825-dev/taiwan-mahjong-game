/* 砰砰大作戰 bang-sync.js — 連線對戰的同步計算（瀏覽器與 Node 共用，不碰網路與畫面）
   房主是裁判：每 1/60 秒算一格，每秒把整個狀態送給大家 20 次。
   客人自己先動（一按就走、一按就放炸彈），收到房主的結果後從那一格重算到現在，差一點點就慢慢滑過去。
   別人的位置照房主送來的，滑順地跟上，不先猜，才不會轉彎時跳來跳去。 */
(function (root) {
  'use strict';
  var node = typeof module !== 'undefined' && module.exports, E = node ? require('./bang-engine.js') : root.BangEngine;
  var STEP = 1 / 60, COUNT = 130; // 倒數格數：從 -130 走到 0 才開始
  var EVERY = 3;                  // 每 3 格送一次（每秒 20 次）
  var KEEP = 30, KEEP_SLOW = 60;  // 每次附上最近幾格的按鍵，掉一兩包也沒關係
  var EV_KEEP = 60;               // 事件（爆炸聲等）重複送幾格
  var WANT = 4, WANT_SLOW = 14;   // 希望按鍵比房主早到幾格
  var AHEAD = 60, QUIET = 500, JUMP = 2.2;
  var DK = [null, 'up', 'down', 'left', 'right'], AX = ['c', 'h', 'v'], ITEMS = Object.keys(E.DROPS), CURSE = ['flip', 'slow', 'spew'], B32 = '0123456789abcdefghijklmnopqrstuv';
  var N = E.W * E.H, POWER = [null, 'remote', 'throw'], WHY = ['', 'wall', 'self', 'fire'], CODE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  function r2(v) { return Math.round(v * 100) / 100; }
  function r3(v) { return Math.round(v * 1000) / 1000; }

  /* ---------- 按鍵 ⇄ 一個字 ---------- */
  function enc(c) { return CODE[DK.indexOf(c.d || null) + DK.indexOf(c.d2 || null) * 5 + (c.bomb ? 25 : 0)]; }
  function dec(ch) { var n = CODE.indexOf(ch); return { d: DK[n % 5], d2: DK[Math.floor(n % 25 / 5)], bomb: n >= 25 }; }

  /* ---------- 狀態 ⇄ 精簡資料 ---------- */
  function hard(i) { var x = i % E.W, y = Math.floor(i / E.W); return !x || !y || x === E.W - 1 || y === E.H - 1 || (x % 2 === 0 && y % 2 === 0); }
  function mask(o) { var m = 0; Object.keys(o).forEach(function (k) { if (o[k]) m |= 1 << k; }); return m; }
  function pack(st) {
    var soft = '', i, b, v;
    for (i = 0; i < N; i += 5) { for (v = 0, b = 0; b < 5; b++) if (st.g[i + b] === E.SOFT) v |= 1 << b; soft += B32[v]; }
    return { t: r3(st.time), s: soft, n: st.fallN, f: st.final ? 1 : 0, o: st.over ? 1 : 0, w: st.winner,
      i: Object.keys(st.items).map(function (k) { return [+k, ITEMS.indexOf(st.items[k])]; }),
      b: st.bombs.map(function (q) {
        var a = [r3(q.x), r3(q.y), r3(q.t), q.fire, q.owner, mask(q.pass), q.v ? q.v[0] : 0, q.v ? q.v[1] : 0, (q.remote ? 1 : 0) + (q.pierce ? 2 : 0) + (q.ice ? 4 : 0)];
        return q.fly > 0 ? a.concat(r3(q.fly), q.fx, q.fy) : a;
      }),
      x: Object.keys(st.flames).map(function (k) { var q = st.flames[k]; return [+k, r2(q.t), AX.indexOf(q.k), q.ice ? 1 : 0]; }),
      p: st.players.map(function (p) {
        return [r3(p.x), r3(p.y), DK.indexOf(p.dir), (p.moving ? 1 : 0) + (p.alive ? 2 : 0) + (p.kick ? 4 : 0) + (p.shield ? 8 : 0) + (p.ai ? 16 : 0), p.bombs, p.fire, r2(p.speed), r2(Math.max(0, p.safe)),
          POWER.indexOf(p.power), r2(p.pierce), r2(p.ghost), p.ice, r2(Math.max(0, p.frozen)), r2(Math.max(0, p.thaw)), p.curse ? CURSE.indexOf(p.curse.k) + 1 : 0, p.curse ? r2(p.curse.t) : 0, p.curse ? r2(p.curse.next) : 0,
          p.rank, r2(p.diedAt), Math.max(0, WHY.indexOf(p.diedBy || ''))];
      }) };
  }
  function unpack(st, d) {
    var i;
    for (i = 0; i < N; i++) st.g[i] = hard(i) ? E.HARD : B32.indexOf(d.s[Math.floor(i / 5)]) >> i % 5 & 1 ? E.SOFT : E.EMPTY;
    for (i = 0; i < d.n; i++) st.g[E.id(st.falls[i][0], st.falls[i][1])] = E.HARD;
    st.time = d.t; st.fallN = d.n; st.final = !!d.f; st.over = !!d.o; st.winner = d.w; st.items = {}; st.flames = {}; st.events = [];
    d.i.forEach(function (a) { st.items[a[0]] = ITEMS[a[1]]; });
    d.x.forEach(function (a) { st.flames[a[0]] = { t: a[1], k: AX[a[2]], ice: !!a[3] }; });
    st.bombs = d.b.map(function (a) {
      var pass = {}; for (var j = 0; j < 4; j++) if (a[5] >> j & 1) pass[j] = true;
      return { x: a[0], y: a[1], t: a[2], fire: a[3], owner: a[4], pass: pass, v: a[6] || a[7] ? [a[6], a[7]] : null, remote: !!(a[8] & 1), pierce: !!(a[8] & 2), ice: !!(a[8] & 4), fly: a[9] || 0, fx: a[10], fy: a[11] };
    });
    d.p.forEach(function (a, j) {
      var p = st.players[j];
      p.x = a[0]; p.y = a[1]; p.dir = DK[a[2]] || 'down'; p.moving = !!(a[3] & 1); p.alive = !!(a[3] & 2); p.kick = !!(a[3] & 4); p.shield = !!(a[3] & 8); p.bot = !!(a[3] & 16); p.ai = false;
      p.bombs = a[4]; p.fire = a[5]; p.speed = a[6]; p.safe = a[7]; p.power = POWER[a[8]]; p.pierce = a[9]; p.ghost = a[10]; p.ice = a[11]; p.frozen = a[12]; p.thaw = a[13];
      p.curse = a[14] ? { k: CURSE[a[14] - 1], t: a[15], lock: 0, next: a[16] } : null; p.rank = a[17]; p.diedAt = a[18]; p.diedBy = WHY[a[19]];
    });
  }
  /* 別人手機送來的東西先檢查，格式不對就不用 */
  function rows(list, max, lens) { return Array.isArray(list) && list.length <= max && list.every(function (a) { return Array.isArray(a) && lens.indexOf(a.length) >= 0 && a.every(function (v) { return typeof v === 'number' && isFinite(v); }); }); }
  function cell(k) { return k >= 0 && k < N && k % 1 === 0; }
  function inside(x, y) { return x >= 0 && y >= 0 && x <= E.W - 1 && y <= E.H - 1; }
  function okState(d, n) {
    return !!d && isFinite(d.t) && typeof d.s === 'string' && d.s.length === Math.ceil(N / 5) && /^[0-9a-v]+$/.test(d.s) && d.n >= 0 && d.n % 1 === 0 && d.n <= 200 && isFinite(d.w) &&
      rows(d.i, N, [2]) && d.i.every(function (a) { return cell(a[0]) && !!ITEMS[a[1]]; }) && rows(d.x, N, [4]) && d.x.every(function (a) { return cell(a[0]) && !!AX[a[2]]; }) &&
      rows(d.b, 60, [9, 12]) && d.b.every(function (a) { return inside(a[0], a[1]) && a[3] >= 0 && a[3] <= 20 && a[4] >= 0 && a[4] < n && Math.abs(a[6]) + Math.abs(a[7]) <= 1; }) &&
      rows(d.p, 4, [20]) && d.p.length === n && d.p.every(function (a) { return inside(a[0], a[1]) && a[14] >= 0 && a[14] <= 3 && a[6] > 0 && a[6] < 20; });
  }

  /* ---------- 房主 ---------- */
  function createHost(level, humans, n, rnd) {
    var g = E.create(level, rnd, false, { n: n, humans: humans });
    return { g: g, tick: -COUNT, evId: 0, events: [], inputs: g.players.map(function () { return { stamp: -1e9, last: 'A', buf: {}, bomb: -1e9, now: false, late: [], seen: 0 }; }) };
  }
  /* 收到第 i 位的按鍵：k＝最後一格的編號，d＝最近幾格 */
  function hostInput(h, i, k, d, now) {
    var q = h.inputs[i];
    if (!q || typeof k !== 'number' || !isFinite(k) || typeof d !== 'string' || !/^[A-Za-x]{1,70}$/.test(d)) return false;
    k = Math.round(k); if (k > h.tick + 600) return false;
    q.seen = now;
    for (var j = 0; j < d.length; j++) {
      var t = k - d.length + 1 + j, bomb = CODE.indexOf(d[j]) >= 25 && t > q.bomb;
      if (bomb) q.bomb = t;
      if (t > h.tick) { if (!(t in q.buf)) q.buf[t] = d[j]; } else if (bomb && t > h.tick - 40) q.now = true; // 晚到的炸彈鍵補放，不會按了沒反應
    }
    if (k > q.stamp) { q.stamp = k; q.last = d[d.length - 1]; }
    q.late = q.late.concat(k - h.tick).slice(-3);
    return true;
  }
  function hostKey(h, i, now) {
    var q = h.inputs[i], ch = q.buf[h.tick], c; delete q.buf[h.tick];
    if (now - q.seen > QUIET) { q.buf = {}; q.now = false; return {}; }
    c = dec(ch || q.last); if (!ch) c.bomb = false;
    if (q.now) { c.bomb = true; q.now = false; }
    return c;
  }
  /* 前進一格；mine＝房主自己的按鍵。回傳這一格的新事件 */
  function hostStep(h, me, mine, now) {
    h.tick++;
    var keys = h.g.players.map(function (p, i) { var c = hostKey(h, i, now); return i === me ? mine : c; });
    h.events = h.events.filter(function (e) { return e.at > h.tick - EV_KEEP; });
    if (h.tick <= 0) return [];
    E.step(h.g, keys, STEP);
    return h.g.events.splice(0).map(function (e) { e.id = ++h.evId; e.at = h.tick; h.events.push(e); return e; });
  }
  function hostPacket(h) {
    return { k: h.tick, g: pack(h.g), e: h.events, m: h.inputs.map(function (q) { return q.late.length ? Math.min.apply(null, q.late) : null; }) };
  }

  /* ---------- 客人 ---------- */
  function createGuest(n, me) {
    var g = E.create('easy', function () { return 0.999999; }, false, { n: n, humans: n }); // 先算的時候不會自己變出道具
    g.pre = true; g.me = me;
    return { g: g, n: n, me: me, tick: null, base: -1e9, acc: 0, rate: 1, hold: -1e9, hist: {}, evSeen: 0, want: WANT, slow: false, next: null, last: null, fresh: [], mine: [], off: { x: 0, y: 0 },
      at: g.players.map(function (p) { return { x: p.x, y: p.y, tx: p.x, ty: p.y, step: 0 }; }) };
  }
  function guestPacket(u, p) {
    if (!p || typeof p.k !== 'number' || !isFinite(p.k) || !okState(p.g, u.n)) return false;
    (Array.isArray(p.e) ? p.e.slice(0, 200) : []).forEach(function (e) { if (e && e.id > u.evSeen) { u.evSeen = e.id; heard(u, e); } });
    var m = u.me < 0 ? (u.tick === null ? null : u.tick - p.k) : Array.isArray(p.m) ? p.m[u.me] : null;
    if (typeof m === 'number' && u.tick !== null && p.k > u.hold) {
      var miss = u.want - m;                                  // 正數＝按鍵太晚到，時鐘要快一點
      if (miss > 8 || miss < -25) { u.tick += Math.min(AHEAD, miss); u.hold = u.tick + 14; u.rate = 1; }
      else u.rate = 1 + Math.max(-0.06, Math.min(0.06, miss * 0.012));
    }
    if (p.k > u.base && (!u.next || p.k > u.next.k)) u.next = p;
    return true;
  }
  /* 自己先算到的聲音（放炸彈、爆炸）已經播過，房主再送來就不重播 */
  function sig(e) { return e.t + ':' + (e.t === 'boom' || e.t === 'break' || e.t === 'fall' ? e.x + ',' + e.y : e.p); }
  function heard(u, e) {
    var s = sig(e);
    for (var i = 0; i < u.mine.length; i++) if (u.mine[i].s === s) { u.mine.splice(i, 1); return; }
    u.fresh.push(e);
  }
  function simulate(u, t, first) {
    if (t <= 0 || u.g.over) { u.g.events = []; return; }
    var keys = []; keys[u.me] = u.hist[t] ? dec(u.hist[t]) : {};
    E.step(u.g, keys, STEP);
    u.g.events.splice(0).forEach(function (e) {
      if (!first || !(e.t === 'boom' || e.t === 'break' || e.t === 'fall' || (e.p === u.me && /^(drop|throw|fire|kick)$/.test(e.t)))) return;
      u.mine.push({ s: sig(e), k: t }); u.fresh.push(e);
    });
  }
  /* 過了 dt 秒；keys＝自己現在按的 */
  function guestAdvance(u, dt, keys) {
    var me = u.g.players[u.me], t;
    if (u.next) {
      var p = u.next, wx = me ? me.x + u.off.x : 0, wy = me ? me.y + u.off.y : 0, start = u.tick === null;
      u.next = null; u.base = p.k; u.last = p.g;
      if (start) u.tick = p.k + u.want + 2;
      u.tick = Math.max(u.tick, p.k);
      unpack(u.g, p.g);
      u.at.forEach(function (a, i) { var q = p.g.p[i]; a.tx = q[0]; a.ty = q[1]; if (start || Math.abs(a.tx - a.x) + Math.abs(a.ty - a.y) > JUMP) { a.x = a.tx; a.y = a.ty; } });
      for (t = p.k + 1; t <= u.tick; t++) simulate(u, t);
      if (me) { u.off.x = start ? 0 : wx - me.x; u.off.y = start ? 0 : wy - me.y; if (Math.abs(u.off.x) + Math.abs(u.off.y) > JUMP) u.off.x = u.off.y = 0; }
      Object.keys(u.hist).forEach(function (k) { if (k < u.tick - 150) delete u.hist[k]; });
      u.mine = u.mine.filter(function (m) { return m.k > u.base - 90; });
    }
    if (u.tick === null) return u.g;
    u.acc += Math.min(0.1, dt) * u.rate;
    while (u.acc >= STEP) {
      u.acc -= STEP;
      if (u.tick - u.base >= AHEAD) continue;                // 房主沒消息：停在這裡等
      u.tick++; u.hist[u.tick] = enc(keys); keys = { d: keys.d, d2: keys.d2 }; simulate(u, u.tick, true); u.used = true;
    }
    var fade = Math.pow(0.0005, dt), near = 1 - Math.exp(-dt * (u.slow ? 8 : 17));
    u.off.x *= fade; u.off.y *= fade;
    u.at.forEach(function (a, i) { var x = (a.tx - a.x) * near, y = (a.ty - a.y) * near; a.x += x; a.y += y; if (i !== u.me) a.step += Math.abs(x) + Math.abs(y); });
    return u.g;
  }
  function guestInput(u) {
    if (u.tick === null) return null;
    var d = ''; for (var t = u.tick - (u.slow ? KEEP_SLOW : KEEP) + 1; t <= u.tick; t++) d += u.hist[t] || 'A';
    return { k: u.tick, d: d };
  }
  function takeFresh(u) { var e = u.fresh; u.fresh = []; return e; }
  /* 拿來畫的那一份：位置換成滑順過的 */
  function shown(u) {
    var s = Object.assign({}, u.g);
    s.players = u.g.players.map(function (p, i) {
      var a = u.at[i], q = Object.assign({}, p);
      if (i === u.me && p.alive) { q.x = p.x + u.off.x; q.y = p.y + u.off.y; } else { q.x = a.x; q.y = a.y; q.step = a.step; }
      return q;
    });
    return s;
  }

  var api = { STEP: STEP, COUNT: COUNT, EVERY: EVERY, WANT: WANT, WANT_SLOW: WANT_SLOW, enc: enc, dec: dec, pack: pack, unpack: unpack, okState: okState, createHost: createHost, hostInput: hostInput, hostStep: hostStep,
    hostPacket: hostPacket, createGuest: createGuest, guestPacket: guestPacket, guestAdvance: guestAdvance, guestInput: guestInput, takeFresh: takeFresh, shown: shown };
  if (node) module.exports = api; else root.BangSync = api;
})(this);
