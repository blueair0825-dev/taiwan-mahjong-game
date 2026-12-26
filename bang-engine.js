/* 砰砰大作戰 bang-engine.js — 規則與電腦對手，沒有畫面。調手感改 CFG、調難度改 LEVELS、道具多寡改 DROPS */
(function (root) {
  'use strict';
  var W = 11, H = 13, EMPTY = 0, HARD = 1, SOFT = 2;
  var CFG = {
    fuse: 2.5, flame: 0.45, chain: 0.07,
    speed: 3.9, speedUp: 0.5, speedMax: 6.4, bombMax: 6, fireMax: 7,
    soft: 0.66, item: 0.48, limit: 90, fallEvery: 0.5, hold: 9, holdTime: 30, finalFuse: 1.3, safeTime: 1.8, kickSpeed: 8,
    remoteMax: 8, throwDist: 3, flyTime: 0.4, powerTime: 15, freeze: 2, iceStay: 1.1, thaw: 1.2, curseTime: 8, curseSlow: 0.45
  };
  /* wait：每走一格想多久；bombs：最多同時放幾顆；attack：多想炸人；lazy：發呆機率；toss：看到機會就丟炸彈的機率；icy：沒注意到冰凍彈的機率；speed：腳程 */
  var LEVELS = {
    easy: { wait: 0.22, bombs: 1, attack: 1.5, lazy: 0.25, speed: 0.8, toss: 0.12, icy: 0.7 },
    normal: { wait: 0.1, bombs: 2, attack: 3, lazy: 0.1, speed: 0.92, toss: 0.3, icy: 0.55 },
    hard: { wait: 0, bombs: 6, attack: 5, lazy: 0, speed: 1, toss: 0.6, icy: 0.4 }
  };
  var DIRS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
  var DK = ['up', 'down', 'left', 'right'];
  /* 道具出現比重：原本五種常見，新的六種少見 */
  var DROPS = { bomb: 22, fire: 20, shoe: 13, kick: 7, shield: 7, remote: 5, throw: 5.5, pierce: 5, ghost: 5, ice: 5.5, skull: 7 };
  var CURSES = ['flip', 'slow', 'spew'], OPP = { up: 'down', down: 'up', left: 'right', right: 'left' };
  function pick(rnd) {
    var sum = 0, k; for (k in DROPS) sum += DROPS[k];
    var n = rnd() * sum; for (k in DROPS) if ((n -= DROPS[k]) < 0) return k;
    return 'bomb';
  }
  function id(x, y) { return y * W + x; }

  function spiral() {
    var out = [], l = 1, t = 1, r = W - 2, b = H - 2, x, y;
    while (l <= r && t <= b) {
      for (x = l; x <= r; x++) out.push([x, t]);
      for (y = t + 1; y <= b; y++) out.push([r, y]);
      if (b > t) for (x = r - 1; x >= l; x--) out.push([x, b]);
      if (r > l) for (y = b - 1; y > t; y--) out.push([l, y]);
      l++; t++; r--; b--;
    }
    return out.filter(function (c) { return c[0] % 2 || c[1] % 2; });
  }

  /* 第 i 塊石頭落下的時間；剩中間最後幾格時先停一陣子，讓大家用炸彈分勝負 */
  function fallAt(st, i) { return CFG.limit + i * CFG.fallEvery + (i >= st.falls.length - CFG.hold ? CFG.holdTime : 0); }

  /* opt（連線用）：n＝總人數，humans＝前幾位是真人。
     st.pre＝客人手機先算的那一份（st.me 是自己）：只先動自己和炸彈，出局、結冰、骷髏這些等房主說了算 */
  function create(level, rnd, allAi, opt) {
    opt = opt || { n: 4, humans: 1 };
    rnd = rnd || Math.random;
    var g = [], x, y, starts = [[1, H - 2], [W - 2, 1], [1, 1], [W - 2, H - 2]];
    for (y = 0; y < H; y++) for (x = 0; x < W; x++) {
      var hard = !x || !y || x === W - 1 || y === H - 1 || (x % 2 === 0 && y % 2 === 0);
      var near = starts.some(function (s) { return Math.abs(s[0] - x) + Math.abs(s[1] - y) <= 1; });
      g.push(hard ? HARD : (!near && rnd() < CFG.soft ? SOFT : EMPTY));
    }
    return {
      g: g, items: {}, bombs: [], flames: {}, time: 0, over: false, winner: -1, events: [], rnd: rnd,
      falls: spiral(), fallN: 0, deaths: 0,
      lv: LEVELS[level] || LEVELS.normal,
      players: starts.slice(0, opt.n).map(function (s, i) {
        return { i: i, x: s[0], y: s[1], dir: 'down', moving: false, alive: true, bombs: 1, fire: 2,
          speed: CFG.speed, kick: false, shield: false, safe: 0, ai: i >= opt.humans || !!allAi, tgt: null, wait: 0, step: 0, diedAt: 0, rank: 0,
          power: null, pierce: 0, ghost: 0, ice: 0, frozen: 0, thaw: 0, curse: null, plan: null, check: 0 };
      })
    };
  }

  function bombAt(st, x, y) {
    for (var i = 0; i < st.bombs.length; i++) { var b = st.bombs[i]; if (Math.round(b.x) === x && Math.round(b.y) === y) return b; }
    return null;
  }
  function open(st, x, y, p) {
    var k = st.g[id(x, y)];
    if (k === HARD || (k === SOFT && !(p && p.ghost > 0))) return false;
    var b = bombAt(st, x, y);
    return !b || !!(p && b.pass[p.i]);
  }
  function left(st, p) { return p.bombs - st.bombs.filter(function (b) { return b.owner === p.i; }).length; }

  function spd(st, p) { return p.speed * (p.ai ? st.lv.speed : 1) * (p.curse && p.curse.k === 'slow' ? CFG.curseSlow : 1); }

  /* 人永遠走在格線上：要轉彎時先自動對齊，差一點點也轉得進去 */
  function move(st, p, d, dist, stop) {
    var v = DIRS[d], hor = v[0] !== 0, a = hor ? 'x' : 'y', o = hor ? 'y' : 'x', s = hor ? v[0] : v[1];
    var c = Math.round(p[a]), r = Math.round(p[o]), off = p[o] - r;
    function ahead(rr) { return hor ? open(st, c + s, rr, p) : open(st, rr, c + s, p); }
    function own(rr) { return hor ? open(st, c, rr, p) : open(st, rr, c, p); }
    var free = ahead(r), to = (c - p[a]) * s, start = dist;
    if (Math.abs(off) > 1e-6) {
      if (!free) {
        var r2 = r + (off > 0 ? 1 : -1);
        if (Math.abs(off) > 0.15 && own(r2) && ahead(r2)) { r = r2; free = true; } else return false;
      }
      var need = r - p[o], k = Math.min(Math.abs(need), dist);
      p[o] += (need > 0 ? k : -k); dist -= k;
      if (Math.abs(p[o] - r) < 1e-6) p[o] = r;
      if (dist <= 0) return true;
    }
    if (!free) {
      if (to > 1e-6) { p[a] += s * Math.min(to, dist); if (Math.abs(p[a] - c) < 1e-6) p[a] = c; return true; }
      if (p.kick && Math.abs(to) < 1e-6) {
        var b = hor ? bombAt(st, c + s, r) : bombAt(st, r, c + s);
        if (b && !b.v && rollFree(st, b, v)) { b.v = v; b.pass = {}; st.events.push({ t: 'kick', p: p.i }); }
      }
      return start !== dist;
    }
    if (stop) dist = Math.min(dist, Math.abs(stop[hor ? 0 : 1] - p[a]));
    p[a] += s * dist;
    if (Math.abs(p[a] - Math.round(p[a])) < 1e-6) p[a] = Math.round(p[a]);
    return true;
  }
  function rollFree(st, b, v) {
    var x = Math.round(b.x) + v[0], y = Math.round(b.y) + v[1];
    if (st.g[id(x, y)] !== EMPTY || st.items[id(x, y)]) return false;
    var o = bombAt(st, x, y);
    if (o && o !== b) return false;
    return !st.players.some(function (p) { return p.alive && Math.abs(p.x - x) < 0.6 && Math.abs(p.y - y) < 0.6; });
  }

  function drop(st, p) {
    var x = Math.round(p.x), y = Math.round(p.y);
    if (!p.alive || left(st, p) <= 0 || st.g[id(x, y)] !== EMPTY || bombAt(st, x, y)) return false;
    var pass = {};
    st.players.forEach(function (q) { if (q.alive && Math.abs(q.x - x) < 1 && Math.abs(q.y - y) < 1) pass[q.i] = true; });
    var far = p.power === 'remote';
    st.bombs.push({ x: x, y: y, t: far ? CFG.remoteMax : st.final ? CFG.finalFuse : CFG.fuse, fire: p.fire, owner: p.i, pass: pass, v: null,
      remote: far, pierce: p.pierce > 0, ice: p.ice > 0, fly: 0 });
    if (p.ice > 0) {
      p.ice--;
      var blind = st.bombs[st.bombs.length - 1].blind = {};
      st.players.forEach(function (q) { if (q !== p && st.rnd() < st.lv.icy) blind[q.i] = true; });
    }
    st.events.push({ t: 'drop', p: p.i });
    return true;
  }
  function mine(st, p) { return st.bombs.filter(function (b) { return b.owner === p.i && b.remote && !b.fly; }); }
  /* 往前丟 3 格；那格有東西就再遠一點，都不行才近一點 */
  function landing(st, x, y, d) {
    var v = DIRS[d], n = [3, 4, 5, 6, 2, 1];
    for (var i = 0; i < n.length; i++) {
      var tx = x + v[0] * n[i], ty = y + v[1] * n[i];
      if (tx > 0 && ty > 0 && tx < W - 1 && ty < H - 1 && st.g[id(tx, ty)] === EMPTY && !bombAt(st, tx, ty)) return [tx, ty];
    }
    return null;
  }
  function underfoot(st, p) {
    var b = bombAt(st, Math.round(p.x), Math.round(p.y));
    return p.power === 'throw' && b && b.owner === p.i && !b.fly && !b.v ? b : null;
  }
  /* 同一顆按鈕：有遙控彈在場就引爆，站在自己的炸彈上就丟，不然就放 */
  function mode(st, p) { return mine(st, p).length ? 'fire' : underfoot(st, p) ? 'throw' : 'drop'; }
  function act(st, p) {
    var m = mode(st, p);
    if (m === 'drop') return drop(st, p);
    if (m === 'fire') { mine(st, p).forEach(function (b) { b.t = 0; }); st.events.push({ t: 'fire', p: p.i }); return true; }
    var b = underfoot(st, p), to = landing(st, b.x, b.y, p.dir);
    if (!to) return false;
    b.fx = b.x; b.fy = b.y; b.x = to[0]; b.y = to[1]; b.fly = CFG.flyTime; b.pass = {};
    st.events.push({ t: 'throw', p: p.i });
    return true;
  }
  function blast(st, x, y, fire, pierce) {
    var cells = [[x, y, 'c']], soft = [];
    DK.forEach(function (d) {
      var v = DIRS[d];
      for (var n = 1; n <= fire; n++) {
        var cx = x + v[0] * n, cy = y + v[1] * n, k = st.g[id(cx, cy)];
        if (k === HARD) break;
        cells.push([cx, cy, v[0] ? 'h' : 'v']);
        if (k === SOFT) { soft.push(id(cx, cy)); if (!pierce) break; }
      }
    });
    return { cells: cells, soft: soft };
  }
  function clear(st, p) {
    return [Math.floor, Math.ceil].every(function (f) { return st.g[id(f(p.x), f(p.y))] === EMPTY; });
  }
  function kill(st, p, why) {
    if (st.pre) return;
    p.alive = false; p.moving = false; p.diedAt = st.time; p.diedBy = why;
    st.deaths++; p.curse = null;
    st.bombs.forEach(function (b) { if (b.owner === p.i && b.remote) { b.remote = false; b.t = Math.min(b.t, 1.5); } });
    st.events.push({ t: 'die', p: p.i, why: why });
  }

  function step(st, input, dt) {
    if (st.over) return;
    st.time += dt;
    st.players.forEach(function (p) {
      if (!p.alive || (st.pre && p.i !== st.me)) return;
      if (p.safe > 0) p.safe -= dt;
      if (p.thaw > 0) p.thaw -= dt;
      p.pierce = Math.max(0, p.pierce - dt);
      /* 還在箱子裡時不會失效，免得卡住 */
      if (p.ghost > 0 && (p.ghost > dt || clear(st, p))) p.ghost = Math.max(0, p.ghost - dt);
      if (p.curse) {
        p.curse.lock -= dt;
        if ((p.curse.t -= dt) <= 0) p.curse = null;
        else if (p.curse.k === 'spew' && p.frozen <= 0 && (p.curse.next -= dt) <= 0) { p.curse.next = 0.5; drop(st, p); }
      }
      if (p.frozen > 0) { p.moving = false; if ((p.frozen -= dt) <= 0) p.thaw = CFG.thaw; return; }
      var c = p.ai ? think(st, p, dt) : (Array.isArray(input) ? input[p.i] : input) || {};
      if (c.face) p.dir = c.face;
      if (c.bomb) act(st, p);
      if (!p.ai && p.curse && p.curse.k === 'flip') c = { d: OPP[c.d], d2: OPP[c.d2] };
      var sp = spd(st, p) * dt;
      p.moving = false;
      if (c.d) {
        p.dir = c.d;
        p.moving = move(st, p, c.d, sp, c.stop);
        if (!p.moving && c.d2 && move(st, p, c.d2, sp)) { p.dir = c.d2; p.moving = true; }
        if (p.moving) p.step += sp;
      }
      st.bombs.forEach(function (b) {
        if (b.pass[p.i] && (Math.round(p.x) !== Math.round(b.x) || Math.round(p.y) !== Math.round(b.y)) &&
          (Math.abs(p.x - b.x) > 0.6 || Math.abs(p.y - b.y) > 0.6)) delete b.pass[p.i];
      });
      var k = id(Math.round(p.x), Math.round(p.y)), it = st.items[k];
      if (it && !(st.pre && it === 'skull')) {
        delete st.items[k];
        if (it === 'bomb') p.bombs = Math.min(CFG.bombMax, p.bombs + 1);
        if (it === 'fire') p.fire = Math.min(CFG.fireMax, p.fire + 1);
        if (it === 'shoe') p.speed = Math.min(CFG.speedMax, p.speed + CFG.speedUp);
        if (it === 'kick') p.kick = true;
        if (it === 'shield') p.shield = true;
        if (it === 'remote' || it === 'throw') p.power = it;
        if (it === 'pierce') p.pierce = CFG.powerTime;
        if (it === 'ghost') p.ghost = CFG.powerTime;
        if (it === 'ice') p.ice = Math.min(3, p.ice + 1);
        if (it === 'skull') { p.curse = { k: CURSES[Math.floor(st.rnd() * 3)], t: CFG.curseTime, lock: 0.5, next: 0.3 }; st.events.push({ t: 'curse', p: p.i, k: p.curse.k }); }
        st.events.push({ t: 'item', p: p.i, k: it });
      }
    });

    /* 骷髏：碰到誰就傳給誰 */
    if (!st.pre) st.players.forEach(function (p) {
      if (!p.alive || !p.curse || p.curse.lock > 0) return;
      var q = st.players.filter(function (o) { return o !== p && o.alive && !o.curse && Math.abs(o.x - p.x) < 0.7 && Math.abs(o.y - p.y) < 0.7; })[0];
      if (!q) return;
      q.curse = p.curse; q.curse.lock = 1; p.curse = null;
      st.events.push({ t: 'curse', p: q.i, k: q.curse.k, from: p.i });
    });

    Object.keys(st.flames).forEach(function (k) { if ((st.flames[k].t -= dt) <= 0) delete st.flames[k]; });

    st.bombs.forEach(function (b) {
      if (b.fly > 0) {
        b.fly = Math.max(0, b.fly - dt);
        st.players.forEach(function (q) { if (q.alive && Math.abs(q.x - b.x) < 1 && Math.abs(q.y - b.y) < 1) b.pass[q.i] = true; });
        return;
      }
      b.t -= dt;
      if (!b.v) return;
      var x = Math.round(b.x), y = Math.round(b.y), toC = (x - b.x) * b.v[0] + (y - b.y) * b.v[1], m = CFG.kickSpeed * dt;
      if (toC >= -1e-6 && toC <= m && !rollFree(st, b, b.v)) { b.x = x; b.y = y; b.v = null; return; }
      b.x += b.v[0] * m; b.y += b.v[1] * m;
    });
    st.bombs.forEach(function (b) { if (!b.fly && st.flames[id(Math.round(b.x), Math.round(b.y))]) b.t = Math.min(b.t, CFG.chain); });

    var due = st.bombs.filter(function (b) { return b.t <= 0 && !b.fly; });
    if (due.length) {
      st.bombs = st.bombs.filter(function (b) { return due.indexOf(b) < 0; });
      var broken = {};
      due.forEach(function (b) {
        var r = blast(st, Math.round(b.x), Math.round(b.y), b.fire, b.pierce);
        r.cells.forEach(function (c) {
          var k = id(c[0], c[1]), old = st.flames[k];
          delete st.items[k];
          st.flames[k] = { t: b.ice ? CFG.iceStay : CFG.flame, k: old && old.k !== c[2] ? 'c' : c[2], ice: !!b.ice && !(old && !old.ice), by: b.owner };
        });
        r.soft.forEach(function (k) { broken[k] = true; });
        st.events.push({ t: 'boom', x: Math.round(b.x), y: Math.round(b.y), n: b.fire, ice: b.ice });
      });
      Object.keys(broken).forEach(function (k) {
        st.g[k] = EMPTY;
        st.events.push({ t: 'break', x: k % W, y: Math.floor(k / W) });
        if (st.rnd() < CFG.item) st.items[k] = pick(st.rnd);
      });
    }

    /* 決戰：石頭停在中間時，每個人火力和炸彈都補強，引信也變短 */
    if (!st.final && st.fallN >= st.falls.length - CFG.hold) {
      st.final = true;
      st.players.forEach(function (p) { p.fire = CFG.fireMax; p.bombs = Math.max(3, p.bombs); });
      st.events.push({ t: 'final' });
    }
    while (st.fallN < st.falls.length && st.time >= fallAt(st, st.fallN)) {
      var f = st.falls[st.fallN++], fk = id(f[0], f[1]);
      st.g[fk] = HARD; delete st.items[fk]; delete st.flames[fk];
      st.bombs = st.bombs.filter(function (b) { return id(Math.round(b.x), Math.round(b.y)) !== fk; });
      st.events.push({ t: 'fall', x: f[0], y: f[1] });
      st.players.forEach(function (p) { if (p.alive && id(Math.round(p.x), Math.round(p.y)) === fk) kill(st, p, 'wall'); });
    }
    st.players.forEach(function (p) {
      var f = st.flames[id(Math.round(p.x), Math.round(p.y))];
      if (!p.alive || p.safe > 0 || !f || st.pre) return;
      if (f.ice) {
        if (p.frozen <= 0 && p.thaw <= 0) { p.frozen = CFG.freeze; st.events.push({ t: 'freeze', p: p.i }); }
        return;
      }
      if (p.shield) { p.shield = false; p.safe = CFG.safeTime; st.events.push({ t: 'shield', p: p.i }); } else kill(st, p, f.by === p.i ? 'self' : 'fire');
    });
    var live = st.players.filter(function (p) { return p.alive; });
    st.players.forEach(function (p) { if (!p.alive && !p.rank) p.rank = live.length + 1; });
    if (live.length <= 1 && !st.pre) {
      st.over = true; st.winner = live.length ? live[0].i : -1;
      if (live.length) live[0].rank = 1;
      st.events.push({ t: 'over' });
    }
  }

  /* ---------- 電腦對手 ---------- */
  /* me：自己的遙控彈由自己決定何時爆，給 3 秒慢慢走；別人的隨時可能爆 */
  function danger(st, extra, me, now) {
    var D = {}, bs = st.bombs.filter(function (b) { return !(me && b.blind && b.blind[me.i]); }).map(function (b) {
      var x = Math.round(b.x), y = Math.round(b.y);
      if (b.v) while (st.g[id(x + b.v[0], y + b.v[1])] === EMPTY && !bombAt(st, x + b.v[0], y + b.v[1])) { x += b.v[0]; y += b.v[1]; }
      var t = b.t + (b.fly || 0), own = me && b.owner === me.i;
      if (b.remote) t = Math.min(t, own ? (now ? 0 : 3) : 1.6);
      return { x: x, y: y, t: t, stay: b.ice ? CFG.iceStay : CFG.flame, hold: b.remote && !(own && now), c: blast(st, x, y, b.fire, b.pierce).cells };
    });
    if (extra) bs.push({ x: extra.x, y: extra.y, t: extra.remote ? 3 : st.final ? CFG.finalFuse : CFG.fuse, stay: extra.ice ? CFG.iceStay : CFG.flame, hold: extra.remote, c: blast(st, extra.x, extra.y, extra.fire, extra.pierce).cells });
    for (var again = true, n = 0; again && n < 20; n++) {
      again = false;
      bs.forEach(function (a) { bs.forEach(function (b) {
        if (a !== b && b.t > a.t + CFG.chain + 0.001 && a.c.some(function (c) { return c[0] === b.x && c[1] === b.y; })) { b.t = a.t + CFG.chain; again = true; }
      }); });
    }
    function add(k, s, e) { (D[k] = D[k] || []).push([s, e]); }
    bs.forEach(function (b) { b.c.forEach(function (c) { add(id(c[0], c[1]), b.t, b.hold ? 999 : b.t + b.stay); }); });
    Object.keys(st.flames).forEach(function (k) { add(k, 0, st.flames[k].t); });
    for (var i = st.fallN; i < st.falls.length; i++) {
      var t = fallAt(st, i) - st.time;
      if (t > 3.5) break;
      add(id(st.falls[i][0], st.falls[i][1]), t, 999);
    }
    return D;
  }
  function reach(st, p, x, y, D) {
    var calm = !D[id(x, y)], sp = spd(st, p), per = 1 / sp + st.lv.wait, seen = {}, q = [{ x: x, y: y, n: 0, prev: null }];
    seen[id(x, y)] = true;
    for (var h = 0; h < q.length; h++) {
      var a = q[h];
      DK.forEach(function (d) {
        var nx = a.x + DIRS[d][0], ny = a.y + DIRS[d][1], k = id(nx, ny);
        if (seen[k] || st.g[k] === HARD || bombAt(st, nx, ny) || (calm && st.items[k] === 'skull')) return;
        var arr = (a.n + 1) * per - st.lv.wait;
        if (st.g[k] === SOFT && p.ghost < arr + 1.5) return;
        var from = arr - 0.6 / sp, to = arr + 0.6 / sp + st.lv.wait;
        if ((D[k] || []).some(function (r) { return from < r[1] + 0.05 && to > r[0] - 0.12; })) return;
        seen[k] = true; q.push({ x: nx, y: ny, n: a.n + 1, prev: a });
      });
    }
    return q;
  }
  function first(n) { while (n.prev && n.prev.prev) n = n.prev; return n; }

  function decide(st, p) {
    var x = Math.round(p.x), y = Math.round(p.y), D = danger(st, null, p), nodes = reach(st, p, x, y, D), i, n;
    /* 中了左右相反：常常走錯邊 */
    if (p.curse && p.curse.k === 'flip' && st.rnd() < 0.4) {
      var wrong = DK.map(function (d) { return { x: x + DIRS[d][0], y: y + DIRS[d][1] }; }).filter(function (c) { return open(st, c.x, c.y, p); });
      if (wrong.length) return { go: wrong[Math.floor(st.rnd() * wrong.length)] };
    }
    if (D[id(x, y)]) {
      for (i = 1; i < nodes.length; i++) if (!D[id(nodes[i].x, nodes[i].y)]) return { go: first(nodes[i]) };
      var best = null, bt = Math.min.apply(null, D[id(x, y)].map(function (r) { return r[0]; }));
      nodes.slice(1).forEach(function (m) {
        var t = Math.min.apply(null, D[id(m.x, m.y)].map(function (r) { return r[0]; }));
        if (t > bt + 0.05) { bt = t; best = m; }
      });
      return best ? { go: first(best) } : {};
    }
    if (!st.final && !p.curse && st.rnd() < st.lv.lazy) return { rest: 0.25 + st.rnd() * 0.4 };
    var foes = st.players.filter(function (q) { return q.alive && q.i !== p.i; });
    var can = Math.min(left(st, p), (st.final ? 3 : st.lv.bombs) - (p.bombs - left(st, p))) > 0 && !mine(st, p).length, late = st.time > CFG.limit - 10 && !st.final, list = [];
    /* 有「丟炸彈」：對手在正前方 3 格附近就丟過去，先確認丟完自己跑得掉 */
    if (can && p.power === 'throw' && st.rnd() < st.lv.toss && st.g[id(x, y)] === EMPTY && !bombAt(st, x, y)) {
      for (i = 0; i < 4; i++) {
        var to = landing(st, x, y, DK[i]);
        if (!to || !foes.some(function (f) { return Math.abs(f.x - to[0]) + Math.abs(f.y - to[1]) <= 1; })) continue;
        var D3 = danger(st, { x: to[0], y: to[1], fire: p.fire, pierce: p.pierce > 0 }, p);
        if (reach(st, p, x, y, D3).some(function (m) { return !D3[id(m.x, m.y)]; })) return { bomb: true, plan: DK[i] };
      }
    }
    var sick = foes.filter(function (f) { return f.curse; });
    for (i = 0; i < nodes.length; i++) {
      n = nodes[i];
      var k = id(n.x, n.y);
      if (D[k] || st.g[k] !== EMPTY) continue;
      /* 躲開帶骷髏的人；自己中招就去追別人 */
      if (n.n && !p.curse && sick.some(function (f) { return Math.abs(f.x - n.x) + Math.abs(f.y - n.y) < 2; })) continue;
      if (st.items[k] && st.items[k] !== 'skull') list.push({ n: n, s: 9 / (n.n + 1) });
      if (late) list.push({ n: n, s: 0.5 - (Math.abs(n.x - 5) + Math.abs(n.y - 6)) * 0.07 - n.n * 0.01, stay: true });
      if (can) {
        var b = blast(st, n.x, n.y, p.fire, p.pierce > 0);
        var hit = foes.filter(function (f) { return b.cells.some(function (c) { return c[0] === Math.round(f.x) && c[1] === Math.round(f.y); }); }).length;
        /* 對手就在旁邊時也會放，把路封起來 */
        var close = foes.filter(function (f) { return Math.abs(f.x - n.x) + Math.abs(f.y - n.y) <= 3; }).length;
        var s = Math.min(3, b.soft.length) * 2 + hit * st.lv.attack + close * st.lv.attack * 0.4;
        if (s) list.push({ n: n, s: s / (n.n + 2), bomb: true });
      }
      /* 沒箱子可炸時往最近的對手靠近 */
      var near = Math.min.apply(null, foes.map(function (f) { return Math.abs(f.x - n.x) + Math.abs(f.y - n.y); }));
      list.push({ n: n, s: p.curse ? 6 - near * 0.5 : 0.3 - near * 0.02 - n.n * 0.004, stay: true });
    }
    list.sort(function (a, b) { return b.s - a.s; });
    for (i = 0; i < list.length; i++) {
      var c = list[i];
      if (c.n.n) return { go: first(c.n) };
      if (c.bomb) {
        var D2 = danger(st, { x: x, y: y, fire: p.fire, pierce: p.pierce > 0, ice: p.ice > 0, remote: p.power === 'remote' }, p);
        var out = reach(st, p, x, y, D2).slice(1).filter(function (m) { return !D2[id(m.x, m.y)]; })[0];
        if (out) return { bomb: true, go: first(out) };
      } else if (c.stay) return { rest: 0.15 };
    }
    return { rest: 0.15 };
  }
  function toward(p, t) {
    var dx = t[0] - p.x, dy = t[1] - p.y;
    if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return null;
    return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up');
  }
  /* 遙控彈：自己站的地方和下一步都安全，而且炸得到人（或等夠久）才按 */
  function trigger(st, p) {
    var bs = mine(st, p);
    if (!bs.length) return false;
    var D = danger(st, null, p, true), at = [[Math.round(p.x), Math.round(p.y)]].concat(p.tgt ? [p.tgt] : []);
    if (at.some(function (c) { return (D[id(c[0], c[1])] || []).some(function (r) { return r[0] < 0.7; }); })) return false;
    return bs.some(function (b) {
      return CFG.remoteMax - b.t > 2.5 || blast(st, Math.round(b.x), Math.round(b.y), b.fire, b.pierce).cells.some(function (c) {
        return st.players.some(function (q) { return q.alive && q !== p && Math.round(q.x) === c[0] && Math.round(q.y) === c[1]; });
      });
    });
  }
  function think(st, p, dt) {
    if (p.plan) { var face = p.plan; p.plan = null; if (underfoot(st, p)) return { bomb: true, face: face }; }
    if ((p.check -= dt) <= 0) { p.check = 0.15 + st.lv.wait; if (trigger(st, p)) return { bomb: true }; }
    if (p.tgt) {
      var d = toward(p, p.tgt), cur = Math.round(p.x) === p.tgt[0] && Math.round(p.y) === p.tgt[1];
      if (d && (cur || open(st, p.tgt[0], p.tgt[1], p))) return { d: d, stop: p.tgt };
      p.tgt = null;
      if (!d) p.wait = st.lv.wait + (st.final ? st.rnd() * 0.8 : 0); // 決戰時會手忙腳亂，才分得出勝負
      else { p.tgt = [Math.round(p.x), Math.round(p.y)]; return {}; }
    }
    if ((p.wait -= dt) > 0) return {};
    var a = decide(st, p);
    if (a.plan) { p.plan = a.plan; return { bomb: true }; }
    if (a.go) p.tgt = [a.go.x, a.go.y];
    else p.wait = a.rest || 0.05;
    return { bomb: a.bomb, d: a.go ? toward(p, p.tgt) : null, stop: p.tgt };
  }

  /* 斷線的人交給電腦代打；回來再還給他 */
  function setAi(p, on) { if (p.ai === on) return; p.ai = on; p.tgt = [Math.round(p.x), Math.round(p.y)]; p.plan = null; p.wait = 0; }

  var api = { setAi: setAi, W: W, H: H, EMPTY: EMPTY, HARD: HARD, SOFT: SOFT, CFG: CFG, LEVELS: LEVELS, DIRS: DIRS, id: id,
    create: create, step: step, blast: blast, drop: drop, act: act, mode: mode, DROPS: DROPS, fallAt: fallAt, move: move, left: left, danger: danger };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.BangEngine = api;
})(this);
