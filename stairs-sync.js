/* 小朋友下樓梯 stairs-sync.js — 連線對戰的同步計算（瀏覽器與 Node 共用，不碰網路與畫面）
   房主是裁判：每 1/60 秒算一格，定時把整個狀態送給大家。
   客人先用自己的按鍵往前算，所以一按就動；收到房主的結果後，從那一格重算到現在，
   差一點點就慢慢滑過去。客人的時鐘比房主早一點，按鍵剛好在需要時送到房主手上。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./stairs-engine.js'));
  else root.StairsSync = factory(root.StairsEngine);
})(typeof self !== 'undefined' ? self : this, function (E) {
  'use strict';
  var COUNT = 135;        // 倒數幾格（2.25 秒）：格數從 -135 走到 0 才開始動
  var KEEP = 24;          // 每次附上最近幾格的按鍵，掉一兩包也沒關係
  var EV_KEEP = 45;       // 事件（叫聲、表情）重複送幾格，掉包也收得到
  var WANT = 4, WANT_SLOW = 13; // 希望按鍵比房主早到幾格；走備用線路時送得少，要早一點
  var AHEAD = 60;         // 房主沒消息時，客人最多先算幾格
  var QUIET = 500;        // 這麼久沒收到按鍵，就當作放開

  function r2(v) { return Math.round(v * 100) / 100; }

  /* ---------- 狀態 ⇄ 精簡資料 ---------- */
  function pack(g) {
    var pairs = {};
    Object.keys(g.pairs).forEach(function (k) { pairs[k] = g.pairs[k].side * (g.pairs[k].hit ? 2 : 1); });
    return { t: r2(g.time), s: r2(g.scroll), f: g.floor, o: g.over ? 1 : 0, b: g.platforms[0].floor, r: pairs,
      p: g.players.map(function (p) {
        return [r2(p.x), r2(p.y), r2(p.vy), p.on, p.drop, p.hp, p.floor, r2(p.safe), r2(p.hurt), p.dir, p.face, p.dead ? 1 : 0];
      }),
      q: g.platforms.map(function (q) { return [Math.round(q.x * 10) / 10, E.TYPES.indexOf(q.type), r2(q.t), q.gone ? 1 : 0]; }) };
  }
  function unpack(g, d) {
    var y0 = Math.round(g.size.h * 0.4) - d.s;
    g.time = d.t; g.scroll = d.s; g.floor = d.f; g.over = !!d.o; g.events = []; g.order = []; g.pairs = {};
    Object.keys(d.r).forEach(function (k) { g.pairs[k] = { side: d.r[k] < 0 ? -1 : 1, hit: Math.abs(d.r[k]) > 1 }; });
    d.p.forEach(function (a, i) {
      var p = g.players[i];
      p.x = a[0]; p.y = a[1]; p.vy = a[2]; p.on = a[3]; p.drop = a[4]; p.hp = a[5]; p.floor = a[6];
      p.safe = a[7]; p.hurt = a[8]; p.dir = a[9]; p.face = a[10]; p.dead = !!a[11]; p.snap = null;
    });
    g.platforms = d.q.map(function (a, i) {
      return { floor: d.b + i, x: a[0], y: y0 + (d.b + i) * E.PLAT_GAP, w: g.size.plat, type: E.TYPES[a[1]] || 'normal', t: a[2], gone: !!a[3] };
    });
    return g;
  }
  /* 網路來的資料先檢查，格式不對就不用 */
  function okState(d, n) {
    return !!d && isFinite(d.t) && isFinite(d.s) && Array.isArray(d.p) && d.p.length === n && Array.isArray(d.q) && d.q.length > 0 &&
      d.q.length < 60 && !!d.r && d.p.every(function (a) { return Array.isArray(a) && a.length === 12 && a.every(isFinite); }) &&
      d.q.every(function (a) { return Array.isArray(a) && a.length === 4 && a.every(isFinite); });
  }

  /* ---------- 房主 ---------- */
  function createHost(opts) {
    var g = E.create(opts);
    return { g: g, tick: -COUNT, evId: 0, events: [],
      inputs: g.players.map(function () { return { stamp: -1e9, last: 0, buf: {}, late: [], seen: 0 }; }) };
  }
  /* 收到第 i 位的按鍵：k＝最後一格的編號，d＝最近幾格（0 左、1 停、2 右） */
  function hostInput(h, i, k, d, now) {
    var q = h.inputs[i];
    if (!q || !isFinite(k) || typeof d !== 'string' || !/^[012]{1,40}$/.test(d)) return;
    k = Math.round(k); q.seen = now;
    if (k > h.tick + 600) return;
    for (var j = 0; j < d.length; j++) {
      var t = k - d.length + 1 + j;
      if (t > h.tick) q.buf[t] = Number(d[j]) - 1;
    }
    if (k > q.stamp) { q.stamp = k; q.last = Number(d[d.length - 1]) - 1; }
    q.late = q.late.concat(k - h.tick).slice(-3);            // 最近三次早到幾格
  }
  function hostDir(h, i, now) {
    var q = h.inputs[i], v = q.buf[h.tick];
    delete q.buf[h.tick];
    if (now - q.seen > QUIET) { q.buf = {}; return 0; }
    return v === undefined ? q.last : v;
  }
  function addEvent(h, ev) { ev.id = ++h.evId; ev.k = h.tick; h.events.push(ev); return ev; }
  /* 前進一格；me＝房主自己是第幾位。回傳這一格的新事件 */
  function hostStep(h, me, dir, now) {
    if (h.g.over) return [];
    h.tick++;
    var dirs = h.g.players.map(function (p, i) { var d = hostDir(h, i, now); return i === me ? dir : d; });
    if (h.tick > 0) E.step(h.g, dirs);
    h.events = h.events.filter(function (e) { return e.k > h.tick - EV_KEEP; });
    return E.takeEvents(h.g).map(function (e) { return addEvent(h, e); });
  }
  function hostPacket(h) {
    var m = h.inputs.map(function (q) { return q.late.length ? Math.min.apply(null, q.late) : null; });
    return { k: h.tick, g: pack(h.g), e: h.events, m: m };
  }

  /* ---------- 客人 ---------- */
  function createGuest(opts, me) {
    var g = E.create(opts);
    return { g: g, me: me, tick: null, base: -1e9, acc: 0, rate: 1, hold: -1e9, hist: {}, evSeen: 0, want: WANT, next: null, fresh: [],
      off: g.players.map(function () { return { x: 0, y: 0 }; }) };
  }
  function guestPacket(u, p) {
    if (!p || !isFinite(p.k) || !okState(p.g, u.g.n)) return false;
    (Array.isArray(p.e) ? p.e : []).forEach(function (e) { if (e && e.id > u.evSeen) { u.evSeen = e.id; u.fresh.push(e); } });
    // 觀看的人沒有按鍵，直接跟房主保持固定距離
    var m = u.me < 0 ? (u.tick === null ? null : u.tick - p.k) : Array.isArray(p.m) ? p.m[u.me] : null;
    if (typeof m === 'number' && u.tick !== null && p.k > u.hold) {
      var miss = u.want - m;                                  // 正數＝按鍵太晚到，時鐘要快一點
      if (miss > 8 || miss < -25) { u.tick += Math.min(AHEAD, miss); u.hold = u.tick + 14; u.rate = 1; }
      else u.rate = 1 + Math.max(-0.06, Math.min(0.06, miss * 0.012));
    }
    if (p.k > u.base && (!u.next || p.k > u.next.k)) u.next = p;
    return true;
  }
  function simulate(u, t) {
    if (t <= 0 || u.g.over) return;
    var out = u.g.players.map(function (p) { return p.dead; });
    E.step(u.g, u.g.players.map(function (p, i) { return i === u.me ? (u.hist[t] || 0) : p.dir; }));
    // 出局只聽房主的：自己先算到的可能會被推翻，畫面不能閃來閃去
    u.g.players.forEach(function (p, i) { if (p.dead && !out[i]) { p.dead = false; u.g.over = false; } });
    u.g.order.length = 0; u.g.events.length = 0;             // 聲音和事件也只聽房主的
  }
  /* 過了 dt 秒；dir＝自己現在按的方向 */
  function guestAdvance(u, dt, dir) {
    if (u.next) {
      var p = u.next, was = u.g.players.map(function (q, i) { return { x: q.x + u.off[i].x, y: q.y + u.off[i].y }; });
      var first = u.tick === null;
      u.next = null; u.base = p.k; u.last = p.g;
      if (first) u.tick = p.k + u.want + 2;
      u.tick = Math.max(u.tick, p.k);
      unpack(u.g, p.g);
      for (var t = p.k + 1; t <= u.tick; t++) simulate(u, t);
      u.g.players.forEach(function (q, i) {
        var dx = was[i].x - q.x, dy = was[i].y - q.y;
        u.off[i] = first ? { x: 0, y: 0 } : { x: dx, y: dy };
      });
      Object.keys(u.hist).forEach(function (k) { if (k < u.tick - KEEP * 6) delete u.hist[k]; });
    }
    if (u.tick === null) return u.g;
    u.acc += Math.min(0.1, dt) * u.rate;
    while (u.acc >= E.STEP) {
      u.acc -= E.STEP;
      if (u.tick - u.base >= AHEAD) continue;                // 房主沒消息：停在這裡等
      u.tick++; u.hist[u.tick] = dir; simulate(u, u.tick);
    }
    var fade = Math.pow(0.0001, dt);                         // 誤差約 0.2 秒滑完
    u.off.forEach(function (o) { o.x *= fade; o.y *= fade; });
    return u.g;
  }
  function guestInput(u) {
    if (u.tick === null) return null;
    var d = '';
    for (var t = u.tick - KEEP + 1; t <= u.tick; t++) d += (u.hist[t] || 0) + 1;
    return { k: u.tick, d: d };
  }
  function takeFresh(u) { var e = u.fresh; u.fresh = []; return e; }
  /* 畫面上的位置：加上還沒滑完的誤差，永遠夾在牆內 */
  function shown(u, i) {
    var p = u.g.players[i], w = u.g.size.w;
    return { x: Math.max(14, Math.min(w - 14, p.x + u.off[i].x)), y: p.y + u.off[i].y };
  }

  return { COUNT: COUNT, WANT: WANT, WANT_SLOW: WANT_SLOW, pack: pack, unpack: unpack, okState: okState, createHost: createHost, hostInput: hostInput, hostStep: hostStep,
    hostPacket: hostPacket, addEvent: addEvent, createGuest: createGuest, guestPacket: guestPacket, guestAdvance: guestAdvance,
    guestInput: guestInput, takeFresh: takeFresh, shown: shown };
});
