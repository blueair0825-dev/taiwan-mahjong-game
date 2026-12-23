/* 小朋友下樓梯 stairs-engine.js — 規則（瀏覽器與 Node 共用，不碰畫面）
   井的大小依人數調整，y 往下變大；人物的 y 是腳底。
   平台一直往上捲，走出平台邊緣就往下掉；頂端有尖刺，掉出底部就出局。
   生命用「半顆愛心」當單位：10＝五顆。下半部是排行榜資料的檢查與排名。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.StairsEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var STEP = 1 / 60;             // 固定步長，快慢手機玩起來一樣
  var SPIKE_H = 16;              // 頂端尖刺高度
  var PLAT_GAP = 66;             // 平台上下間距
  var BODY_H = 41, FOOT = 10;    // 人物高、腳的半寬
  var BODY_W = 24;               // 兩人靠到這麼近就算碰到
  var GRAVITY = 1100, MAX_FALL = 430, SPRING_V = 380, BELT_V = 70;
  var MAX_HP = 10, HURT = 1;     // 半顆為單位
  var FLIP_DELAY = 0.28;         // 翻轉平台踩上去多久翻掉
  var SAFE_TIME = 0.8;           // 撞到頂端後的短暫保護
  var PUSH_RATE = 0.5;           // 推著人走的速度＝平常跑步的一半
  var PART = 4;                  // 從上面掉到別人身上時，每步最多錯開多少
  /* 地圖寬、平台寬：人越多看得越廣、平台越寬（人物大小不變，看起來就變小） */
  var SIZES = { 1: { w: 420, plat: 105 }, 2: { w: 460, plat: 120 }, 3: { w: 500, plat: 135 }, 4: { w: 540, plat: 150 } };
  var SPEEDS = { slow: 0.75, normal: 1, fast: 1.3 };
  var SPEED_LABELS = { slow: '慢', normal: '普通', fast: '快' };
  var TYPES = ['normal', 'spike', 'spring', 'left', 'right', 'flip'];

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function sizeFor(n) {
    var s = SIZES[n] || SIZES[1];
    return { w: s.w, h: Math.round(s.w * 14 / 9), plat: s.plat,
      minDx: s.plat * 0.5, maxDx: s.plat * 1.5, walk: 200 * s.w / 420 };
  }
  /* 後台可調：hearts 幾顆愛心（1～5）、heal 每幾層補半顆（0＝不補） */
  var HEALS = [10, 20, 30, 0];
  function normHearts(v) { v = Math.round(Number(v)); return v >= 1 && v <= 5 ? v : MAX_HP / 2; }
  function normHeal(v) { v = v == null || v === '' ? 10 : Number(v); return HEALS.indexOf(v) >= 0 ? v : 10; }
  function normSpeed(s) { return SPEEDS.hasOwnProperty(s) ? s : 'normal'; }
  /* 往上捲的速度：越往下越快，有上限；地圖高就等比例快，體感才一樣 */
  function scrollSpeed(g) {
    return Math.min(160, 58 + g.floor * 0.9) * SPEEDS[g.speed] * g.size.h / 560;
  }

  /* 決定平台種類：前 3 層一定是普通；尖刺不會連續兩層 */
  function pickType(floor, prevType, rnd) {
    if (floor <= 3) return 'normal';
    var hard = Math.min(1, floor / 80);
    var r = rnd();
    if ((r -= prevType === 'spike' ? 0 : 0.13 + 0.09 * hard) < 0) return 'spike';
    if ((r -= 0.10) < 0) return 'spring';
    if ((r -= 0.09) < 0) return 'left';
    if ((r -= 0.09) < 0) return 'right';
    if ((r -= 0.10 + 0.06 * hard) < 0) return 'flip';
    return 'normal';
  }
  /* 下一塊平台的左右位置（中心點），保證走得到 */
  function pickX(prevX, size, rnd) {
    var lo = size.plat / 2 + 4, hi = size.w - size.plat / 2 - 4;
    var d = size.minDx + rnd() * (size.maxDx - size.minDx);
    var dir = rnd() < 0.5 ? -1 : 1, x = prevX + dir * d;
    if (x < lo || x > hi) dir = prevX > size.w / 2 ? -1 : 1; // 會撞牆就往比較空的那邊
    return clamp(prevX + dir * d, lo, hi);
  }
  function fill(g) {
    var last = g.platforms[g.platforms.length - 1];
    while (last.y < g.size.h + PLAT_GAP) {
      var floor = last.floor + 1;
      last = { floor: floor, x: pickX(last.x, g.size, g.rnd), y: last.y + PLAT_GAP, w: g.size.plat,
        type: pickType(floor, last.type, g.rnd), t: 0, gone: false };
      g.platforms.push(last);
    }
  }
  /* opts：players 人數 1～4、speed 慢/普通/快、rnd 亂數 */
  function create(opts) {
    opts = opts || {};
    var n = clamp(Math.floor(opts.players) || 1, 1, 4), size = sizeFor(n), y = Math.round(size.h * 0.4);
    var g = { n: n, size: size, speed: normSpeed(opts.speed), maxHp: normHearts(opts.hearts) * 2, heal: normHeal(opts.heal), rnd: opts.rnd || Math.random,
      over: false, time: 0, scroll: 0, floor: 0, events: [], players: [], order: [], winner: -1, pairs: {}, snap: null,
      platforms: [{ floor: 0, x: size.w / 2, y: y, w: size.plat, type: 'normal', t: 0, gone: false }] };
    for (var i = 0; i < n; i++)
      g.players.push({ i: i, x: size.w / 2 + (i - (n - 1) / 2) * (BODY_W + 6), y: y, vy: 0, on: 0, drop: -1,
        hp: g.maxHp, floor: 0, safe: 0, hurt: 0, dir: 0, face: 1, dead: false, why: '', snap: null });
    fill(g);
    return g;
  }
  function platformAt(g, floor) {
    for (var i = 0; i < g.platforms.length; i++) if (g.platforms[i].floor === floor) return g.platforms[i];
    return null;
  }
  function overlaps(p, plat) {
    return p.x + FOOT > plat.x - plat.w / 2 && p.x - FOOT < plat.x + plat.w / 2;
  }
  function emit(g, type, p) { g.events.push({ type: type, i: p.i, floor: p.floor }); }

  /* 某一刻的畫面，只記位置，排行榜點開時再重畫 */
  function snapshot(g, p, why) {
    return { n: g.n, i: p.i, floor: p.floor, hp: p.hp, why: why, scroll: Math.round(g.scroll),
      x: Math.round(p.x), y: Math.round(p.y), face: p.face, air: p.on < 0 ? 1 : 0,
      plats: g.platforms.filter(function (q) { return !q.gone && q.y > 0 && q.y < g.size.h + 10; })
        .map(function (q) { return [q.floor, Math.round(q.x), Math.round(q.y), TYPES.indexOf(q.type)]; }) };
  }
  function die(g, p, why) {
    if (p.dead) return;
    p.dead = true; p.why = why; g.order.push(p.i);
    emit(g, why === 'fall' ? 'fall' : why === 'left' ? 'left' : 'dead', p);
    if (g.players.every(function (q) { return q.dead; })) {
      g.over = true; g.last = p.i;                       // 最後一個死掉的人
      if (g.n > 1) g.winner = p.i;                       // 活到最後的人贏
      g.snap = why === 'fall' && p.snap ? p.snap : snapshot(g, p, why);
      emit(g, 'over', p);
    }
  }
  function hurt(g, p, why) {
    p.hp = Math.max(0, p.hp - HURT); p.hurt = 0.6;
    if (p.hp === 0) die(g, p, why); else emit(g, 'hurt', p);
  }
  function land(g, p, plat) {
    p.y = plat.y; p.vy = 0; p.on = plat.floor; p.drop = -1;
    if (plat.floor > p.floor) {
      var tens = Math.floor(plat.floor / 10) - Math.floor(p.floor / 10);
      var more = g.heal ? Math.floor(plat.floor / g.heal) - Math.floor(p.floor / g.heal) : 0, old = p.hp;
      p.floor = plat.floor; g.floor = Math.max(g.floor, p.floor);
      p.hp = Math.min(g.maxHp, p.hp + more);
      if (tens > 0) { emit(g, 'ten', p); g.events[g.events.length - 1].heal = p.hp - old; }
    }
    if (plat.type === 'spike') { hurt(g, p, 'spike'); return; }
    if (plat.type === 'spring') { p.vy = -SPRING_V; p.on = -1; plat.t = 0.25; emit(g, 'spring', p); }
    else emit(g, 'land', p);
  }

  /* 左右移動＋互推。推的人和被推的人一起用一半速度走；對方按反方向就頂住。
     每一對靠近的人記住誰在左邊（side），所以永遠不會穿過對方；最後再一起夾在牆內。 */
  function move(g) {
    var half = FOOT + 4, w = g.size.w, ps = g.players.filter(function (p) { return !p.dead; });
    var pairs = [], old = g.pairs, i, j, k, m;
    g.pairs = {};
    ps.forEach(function (p) {
      var plat = p.on >= 0 ? platformAt(g, p.on) : null;
      p.belt = plat && plat.type === 'left' ? -BELT_V : plat && plat.type === 'right' ? BELT_V : 0;
      p.v = p.dir * g.size.walk + p.belt; p.team = [p];
    });
    // 找出同高度的每一對
    for (i = 0; i < ps.length; i++) for (j = i + 1; j < ps.length; j++) {
      var p = ps[i], q = ps[j], key = p.i + '-' + q.i;
      if (Math.abs(p.y - q.y) >= BODY_H * 0.8) continue;
      var was = old[key], side = was ? was.side : q.x >= p.x ? 1 : -1; // 1：p 在左、q 在右
      var L = side > 0 ? p : q, R = side > 0 ? q : p, gap = R.x - L.x;
      var pair = { L: L, R: R, side: side, need: gap >= BODY_W ? BODY_W : Math.min(BODY_W, gap + PART), hit: !!(was && was.hit) };
      if (gap > BODY_W + 6) pair.hit = false;
      pair.touch = gap <= BODY_W + 0.01;
      g.pairs[key] = pair; pairs.push(pair);
    }
    // 碰在一起又互相靠近的人，合成一隊一起走
    for (var again = true, guard = 0; again && guard < 8; guard++) {
      again = false;
      for (k = 0; k < pairs.length; k++) {
        m = pairs[k];
        if (!m.touch || m.L.team === m.R.team || m.L.v <= m.R.v + 0.01) continue;
        if (!m.hit) { m.hit = true; if (m.L.dir || m.R.dir) g.events.push({ type: 'bump', i: m.L.dir ? m.L.i : m.R.i, floor: 0 }); }
        var team = m.L.team.concat(m.R.team), net = 0, belt = 0, sum = 0;
        team.forEach(function (x) { net += x.dir; belt += x.belt; sum += x.v; });
        var v = Math.abs(net) === team.length ? sum / team.length // 大家同方向跑，不算推
          : (net > 0 ? 1 : net < 0 ? -1 : 0) * g.size.walk * PUSH_RATE + belt / team.length;
        team.forEach(function (x) { x.team = team; x.v = v; });
        again = true;
      }
    }
    ps.forEach(function (x) { x.x = clamp(x.x + x.v * STEP, half, w - half); });
    // 不重疊、不出牆：反覆修正到大家都對為止
    for (var n = 0; n < 60; n++) {
      var worst = 0;
      for (k = 0; k < pairs.length; k++) {
        m = pairs[k];
        var lack = m.need - (m.R.x - m.L.x);
        if (lack <= 0.0005) continue;
        worst = Math.max(worst, lack);
        var goL = Math.min(lack / 2, m.L.x - half), goR = Math.min(lack - goL, w - half - m.R.x);
        goL = Math.min(lack - goR, m.L.x - half);          // 一邊靠牆，另一邊讓開
        m.L.x -= goL; m.R.x += goR;
      }
      if (worst < 0.001) break;
    }
  }

  /* 前進一小步；dirs：單人給 -1/0/1，多人給陣列 */
  function step(g, dirs) {
    if (g.over) return g;
    if (!Array.isArray(dirs)) dirs = [dirs];
    var dy = scrollSpeed(g) * STEP, i, k, p, plat;
    g.time += STEP; g.scroll += dy;

    // 1. 平台往上捲
    for (i = 0; i < g.platforms.length; i++) {
      plat = g.platforms[i]; plat.py = plat.y; plat.y -= dy; plat.used = false;
      if (plat.type === 'spring' && plat.t > 0) plat.t = Math.max(0, plat.t - STEP);
    }
    while (g.platforms[0].y < -30) g.platforms.shift();
    fill(g);

    // 2. 左右移動（輸送帶會帶著走，被撞會滑出去）
    for (k = 0; k < g.n; k++) {
      p = g.players[k]; if (p.dead) continue;
      p.safe = Math.max(0, p.safe - STEP); p.hurt = Math.max(0, p.hurt - STEP);
      p.dir = clamp(Math.round(dirs[k]) || 0, -1, 1); if (p.dir) p.face = p.dir;
    }
    move(g);

    // 3. 翻轉平台：有人站著就開始倒數，時間到大家一起掉
    for (k = 0; k < g.n; k++) {
      p = g.players[k]; if (p.dead || p.on < 0) continue;
      plat = platformAt(g, p.on);
      if (!plat || plat.type !== 'flip' || plat.used) continue;
      plat.used = true; plat.t += STEP;
      if (plat.t >= FLIP_DELAY) { plat.gone = true; emit(g, 'flip', p); }
    }
    for (k = 0; k < g.n; k++) { p = g.players[k]; if (!p.dead) fallAndLand(g, p); if (g.over) break; }
    return g;
  }
  function fallAndLand(g, p) {
    var on = p.on >= 0 ? platformAt(g, p.on) : null;
    if (on && !on.gone && overlaps(p, on)) p.y = on.y;
    else if (p.on >= 0) { p.on = -1; p.vy = 0; }
    if (p.on < 0) {
      var py = p.y;
      p.vy = Math.min(MAX_FALL, p.vy + GRAVITY * STEP); p.y += p.vy * STEP;
      if (p.vy > 0) for (var i = 0; i < g.platforms.length; i++) {
        var plat = g.platforms[i];
        if (plat.gone || plat.floor === p.drop || plat.py == null) continue;
        if (py <= plat.py + 0.01 && p.y >= plat.y && overlaps(p, plat)) { land(g, p, plat); break; }
      }
    }
    if (p.dead) return;
    // 碰到頂端尖刺：扣血，並穿過腳下的平台往下掉
    if (p.y - BODY_H < SPIKE_H) {
      if (p.on >= 0) p.drop = p.on;
      p.on = -1; p.y = SPIKE_H + BODY_H; p.vy = Math.max(p.vy, 60);
      if (p.safe <= 0) { p.safe = SAFE_TIME; hurt(g, p, 'top'); if (p.dead) return; }
    }
    // 快掉出去、還看得到人的那一刻先記下來，排行榜的最後畫面用
    if (!p.snap && p.y > g.size.h - 6) p.snap = snapshot(g, p, 'fall');
    if (p.y - BODY_H > g.size.h) die(g, p, 'fall');
  }
  /* 有人斷線：算出局，層數照記，其他人繼續玩 */
  function leave(g, i) { if (!g.over && g.players[i]) die(g, g.players[i], 'left'); return g; }
  /* 名次：越晚出局越前面 */
  function ranking(g) {
    return g.players.filter(function (p) { return !p.dead; }).concat(g.order.slice().reverse().map(function (i) { return g.players[i]; }));
  }
  function takeEvents(g) { var e = g.events; g.events = []; return e; }

  /* ---------- 排行榜資料 ---------- */
  var WHYS = ['top', 'spike', 'fall', 'left'];
  function num(v, a, b) { v = Math.round(Number(v)); return isFinite(v) ? clamp(v, a, b) : a; }
  function cleanName(n) { return String(n == null ? '' : n).trim().slice(0, 10); }
  function cleanId(a) { return /^([a-z]{2,12}|ph-[0-9a-z]{6,14})$/.test(a) ? a : 'handsome'; }
  /* 雲端資料不一定可信：數字夾範圍、種類不對就丟掉 */
  function normSnap(s) {
    if (!s || typeof s !== 'object' || !Array.isArray(s.plats)) return null;
    var n = num(s.n, 1, 4), size = sizeFor(n);
    return { n: n, i: num(s.i, 0, 3), floor: num(s.floor, 0, 9999), hp: num(s.hp, 0, MAX_HP),
      why: WHYS.indexOf(s.why) >= 0 ? s.why : 'fall', scroll: num(s.scroll, 0, 1e7),
      x: num(s.x, 0, size.w), y: num(s.y, 0, size.h + BODY_H), face: Number(s.face) < 0 ? -1 : 1, air: s.air ? 1 : 0,
      name: cleanName(s.name), avatar: cleanId(s.avatar),
      plats: s.plats.slice(0, 24).filter(Array.isArray).map(function (q) {
        return [num(q[0], 0, 9999), num(q[1], 0, size.w), num(q[2], -20, size.h + 20), num(q[3], 0, TYPES.length - 1)];
      }) };
  }
  function normRecord(r) {
    if (!r || typeof r !== 'object' || r.game !== 'stairs') return null;
    var name = cleanName(r.name), floor = num(r.floor, 0, 9999);
    if (!name || !floor || !SPEEDS.hasOwnProperty(r.speed)) return null;
    return { game: 'stairs', type: r.type === 'human' ? 'human' : 'solo', speed: r.speed,
      ts: Math.max(0, Number(r.ts) || 0), name: name, avatar: cleanId(r.avatar), floor: floor,
      mates: (Array.isArray(r.mates) ? r.mates : []).slice(0, 3).filter(function (m) { return m && cleanName(m.name); })
        .map(function (m) { return { name: cleanName(m.name), avatar: cleanId(m.avatar), floor: num(m.floor, 0, 9999) }; }),
      snap: normSnap(r.snap) };
  }
  /* 每人只留最高一次；同層數先達到的在前面 */
  function standings(records, type, speed) {
    var best = {};
    Object.keys(records || {}).forEach(function (id) {
      var r = normRecord(records[id]);
      if (!r || r.type !== type || r.speed !== speed) return;
      var k = '=' + r.name, old = best[k];
      if (!old || r.floor > old.floor || (r.floor === old.floor && r.ts < old.ts)) best[k] = r;
    });
    return Object.keys(best).map(function (k) { return best[k]; })
      .sort(function (a, b) { return b.floor - a.floor || a.ts - b.ts; });
  }
  /* 每人每榜固定一個編號，破紀錄就蓋掉舊的 */
  function recordId(type, speed, name) {
    var hex = '';
    for (var i = 0; i < name.length; i++) hex += ('000' + name.charCodeAt(i).toString(16)).slice(-4);
    return 'stairs-' + type + '-' + speed + '-' + hex;
  }

  return {
    STEP: STEP, SPIKE_H: SPIKE_H, PLAT_GAP: PLAT_GAP, BODY_H: BODY_H, BODY_W: BODY_W, MAX_HP: MAX_HP, HURT: HURT,
    FLIP_DELAY: FLIP_DELAY, SPEEDS: SPEEDS, SPEED_LABELS: SPEED_LABELS, TYPES: TYPES,
    sizeFor: sizeFor, normSpeed: normSpeed, HEALS: HEALS, normHearts: normHearts, normHeal: normHeal, create: create, step: step, land: land, leave: leave, ranking: ranking, takeEvents: takeEvents, snapshot: snapshot,
    pickType: pickType, pickX: pickX, scrollSpeed: scrollSpeed,
    normRecord: normRecord, normSnap: normSnap, standings: standings, recordId: recordId
  };
});
