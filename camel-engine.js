/* 駱駝大賽 camel-engine.js — 規則、電腦對手、成績整理（沒有畫面，node 也能跑）
   五隻正常駱駝往終點跑、兩隻逆行駱駝往回跑；駱駝會疊在背上一起被背著走。
   每段（leg）七顆骰子各擲一次：下注領先、擲骰前進、放加速／減速板、猜冠軍／墊底。
   狀態 g 全部可 JSON 序列化（換房主備份用）；隨機種子存在 g.seed，rand(g) 步進。 */
(function (root, make) { if (typeof module === 'object' && module.exports) module.exports = make(); else root.CamelEngine = make(); })(this, function () {
  'use strict';
  var NORMAL = ['red', 'blue', 'yellow', 'green', 'purple'];
  var CRAZY = ['black', 'white'];
  var CAMELS = NORMAL.concat(CRAZY);
  var NAMES = { red: '紅駱駝', blue: '藍駱駝', yellow: '黃駱駝', green: '綠駱駝', purple: '紫駱駝', black: '黑駱駝', white: '白駱駝' };
  var COLORS = { red: '#c93b32', blue: '#2767c9', yellow: '#d9930d', green: '#2e9e57', purple: '#7c4dbc', black: '#222222', white: '#9aa3ad' };
  var MAX = 6, MIN = 2, TRACK = 16, LEVELS = ['easy', 'normal', 'hard'];
  var TICKETS = [5, 3, 2];              // 每隻正常駱駝每段的下注票（由高到低取）
  var GUESS_PAY = [8, 5, 3, 2, 1];      // 猜冠軍／墊底：第 1、2、3、4、5 個押中者得的金幣（第 5 個起都是 1）
  function normLevel(v) { return LEVELS.indexOf(v) >= 0 ? v : 'normal'; }
  function isNormal(c) { return NORMAL.indexOf(c) >= 0; }
  function isCrazy(c) { return CRAZY.indexOf(c) >= 0; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  /* ---------- 隨機：mulberry32，種子存回 g.seed（同種子同結果，可序列化續玩） ---------- */
  function rand(g) {
    g.seed = (g.seed + 0x6D2B79F5) >>> 0;
    var t = g.seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  function die(g) { return 1 + Math.floor(rand(g) * 3); } // 六面 1,1,2,2,3,3

  /* ---------- 疊（stacks）：{ 格號字串: [由下到上的駱駝 id] } ---------- */
  function posIn(stacks, camel) {
    for (var k in stacks) if (stacks[k].indexOf(camel) >= 0) return Number(k);
    return -1;
  }
  function posOf(g, camel) { return posIn(g.stacks, camel); }
  function heightOf(g, camel) {
    var p = posOf(g, camel);
    return p < 0 ? -1 : g.stacks[String(p)].indexOf(camel);
  }
  function rankingStacks(stacks) { // 正常駱駝名次：格號大者在前，同格上面者在前
    return NORMAL.map(function (c) {
      var p = posIn(stacks, c);
      return { c: c, p: p, h: p < 0 ? -1 : stacks[String(p)].indexOf(c) };
    }).sort(function (a, b) { return b.p - a.p || b.h - a.h; }).map(function (x) { return x.c; });
  }
  function ranking(g) { return rankingStacks(g.stacks); }
  function finished(stacks) { return NORMAL.some(function (c) { return posIn(stacks, c) > TRACK; }); }

  /* 移動一整段（自己＋背上全部）。tiles 只讀不改（板塊整段保留、可重複觸發，但一次移動只觸發一次）。
     正常駱駝前進、落既有疊最上面；逆行駱駝後退、鑽到既有疊最下面（整疊之後被它往回背）。
     落點有板塊就再移 dir 格，不連鎖；落位只看移動者：正常駱駝永遠疊最上面（踩 ±1 板也一樣），只有黑/白逆行鑽最下面。回傳 {from, land, to, tile, carried}。 */
  function moveOnStacks(stacks, tiles, camel, value) {
    var from = posIn(stacks, camel), key = String(from), stack = stacks[key];
    var carried = stack.slice(stack.indexOf(camel));
    var rest = stack.slice(0, stack.indexOf(camel));
    if (rest.length) stacks[key] = rest; else delete stacks[key];
    var land = isCrazy(camel) ? Math.max(0, from - value) : from + value;
    var tile = tiles[String(land)] || null, to = land, onTop = !isCrazy(camel);
    if (tile) { to = land + tile.dir; } /* 踩板只改落點格，不改上下：正常在上、逆行在下 */
    var dest = stacks[String(to)] || [];
    stacks[String(to)] = onTop ? dest.concat(carried) : carried.concat(dest);
    return { from: from, land: land, to: to, tile: tile ? { pos: land, dir: tile.dir, owner: tile.p } : null, carried: carried };
  }

  function shuffled(list) { /* 開局抓位：隨機打亂行動順序（真人/電腦/Muse 混合），回新陣列不改原陣列 */
    var a = (list || []).slice();
    for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }
  function freshTickets() {
    var t = {};
    NORMAL.forEach(function (c) { t[c] = TICKETS.slice(); });
    return t;
  }
  function setEvent(g, ev) { ev.seq = (g.lastEvent ? g.lastEvent.seq : 0) + 1; g.lastEvent = ev; }

  function newGame(n, seed) {
    n = Math.max(MIN, Math.min(MAX, Math.floor(Number(n)) || MIN));
    var g = {
      n: n, phase: 'play', leg: 1, turn: 0, ply: 0, coins: [],
      stacks: {}, diceLeft: CAMELS.slice(), rolled: [], tickets: freshTickets(),
      bets: [], tiles: {}, champ: [], loser: [], legResult: null, final: null, legRoll: [], legTile: [],
      lastEvent: null, seed: (seed === undefined || seed === null ? Math.floor(Math.random() * 4294967296) : Math.floor(Number(seed)) || 0) >>> 0
    };
    for (var i = 0; i < n; i++) { g.coins.push(3); g.legRoll.push(0); g.legTile.push(0); }
    var start = {};
    NORMAL.forEach(function (c) { // 固定 red..purple 順序各擲 1-3，疊在該格既有駱駝背上
      var p = die(g);
      (g.stacks[String(p)] = g.stacks[String(p)] || []).push(c);
      start[c] = p;
    });
    var blackPos = TRACK + 1 - die(g), whitePos = TRACK + 1 - die(g), tries = 0;
    while (whitePos === blackPos && tries < 20) { whitePos = TRACK + 1 - die(g); tries++; } // 黑白不可同格：重擲白
    if (whitePos === blackPos) whitePos -= 1; // 仍同格就往回（往起點方向）挪一格
    [[ 'black', blackPos ], [ 'white', whitePos ]].forEach(function (pair) { // 逆行駱駝鑽到既有疊下面
      var k = String(pair[1]);
      g.stacks[k] = [pair[0]].concat(g.stacks[k] || []);
      start[pair[0]] = pair[1];
    });
    setEvent(g, { type: 'start', start: start });
    return g;
  }

  /* ---------- 結算（金幣不低於 0，逐筆套用，delta 記實際增減） ---------- */
  function settleBets(g) { // 本段下注：領先得票面值、第二名得 1、其他 -1
    var rank = ranking(g), delta = g.coins.map(function () { return 0; }), detail = [];
    g.bets.forEach(function (b) {
      var want = b.camel === rank[0] ? b.value : b.camel === rank[1] ? 1 : -1;
      var before = g.coins[b.p];
      g.coins[b.p] = Math.max(0, before + want);
      delta[b.p] += g.coins[b.p] - before;
      detail.push({ p: b.p, camel: b.camel, value: b.value, delta: g.coins[b.p] - before });
    });
    return { leader: rank[0], second: rank[1], delta: delta, detail: detail, ranking: rank,
      rollCoins: (g.legRoll || []).slice(), tileCoins: (g.legTile || []).slice(), coins: g.coins.slice() };
  }
  function settleGuesses(g, list, answer) { // 依押注順序翻：押中者依第幾個押中得 8/5/3/2/1，押錯 -1
    var hits = 0;
    return list.map(function (b) {
      var hit = b.camel === answer, want, hitOrder = 0;
      if (hit) { hits++; hitOrder = hits; want = GUESS_PAY[Math.min(hits, GUESS_PAY.length) - 1]; } else want = -1;
      var before = g.coins[b.p];
      g.coins[b.p] = Math.max(0, before + want);
      return { p: b.p, camel: b.camel, delta: g.coins[b.p] - before, hit: hit, hitOrder: hitOrder };
    });
  }
  function computeFinal(g) { // 結束當下就把金幣套用到 g.coins（畫面翻牌只是呈現，用 delta 推算餘額）
    var leg = settleBets(g), rank = ranking(g);
    var champBets = settleGuesses(g, g.champ, rank[0]);
    var loserBets = settleGuesses(g, g.loser, rank[4]);
    var order = g.coins.map(function (_, i) { return i; })
      .sort(function (a, b) { return g.coins[b] - g.coins[a] || a - b; }); // 同分取最小 index
    g.final = {
      champ: rank[0], loser: rank[4], ranking: rank, legDelta: leg.delta,
      champBets: champBets, loserBets: loserBets,
      coins: g.coins.slice(), winner: order[0], order: order
    };
    g.phase = 'final';
  }

  /* ---------- 行動：檢查 phase 與 turn，成功推進 turn/ply，失敗不改狀態 ---------- */
  function canAct(g, p) { return g.phase === 'play' && p === g.turn && p >= 0 && p < g.n; }
  function advance(g) { g.turn = (g.turn + 1) % g.n; g.ply++; }

  function bet(g, p, camel) { // 下注領先：取該駱駝剩餘最高票
    if (!canAct(g, p) || !isNormal(camel) || !g.tickets[camel].length) return false;
    var value = g.tickets[camel].shift();
    g.bets.push({ p: p, camel: camel, value: value });
    setEvent(g, { type: 'bet', p: p, camel: camel, value: value });
    advance(g); return true;
  }

  function roll(g, p) { // 擲骰：隨機抽一隻未擲的、點數 1-3，擲骰者 +1 金幣
    if (!canAct(g, p) || !g.diceLeft.length) return false;
    var camel = g.diceLeft.splice(Math.floor(rand(g) * g.diceLeft.length), 1)[0];
    var value = die(g);
    g.rolled.push({ camel: camel, value: value, by: p });
    g.coins[p] += 1; if (!g.legRoll) { g.legRoll = g.coins.map(function () { return 0; }); g.legTile = g.coins.map(function () { return 0; }); }
    g.legRoll[p]++;
    var mv = moveOnStacks(g.stacks, g.tiles, camel, value);
    if (mv.tile) { g.coins[mv.tile.owner] += 1; g.legTile[mv.tile.owner]++; } // 板塊主人 +1（板塊保留不移除）
    var end = null;
    if (finished(g.stacks)) { computeFinal(g); end = 'final'; }
    else if (!g.diceLeft.length) { g.legResult = settleBets(g); g.phase = 'legEnd'; end = 'leg'; }
    setEvent(g, { type: 'roll', p: p, camel: camel, value: value, from: mv.from, to: mv.to, tile: mv.tile, carried: mv.carried, sprint: value === 3, end: end });
    advance(g); return true;
  }

  function nextLeg(g) { // 段結算呈現完由房主呼叫；turn 已是下一個行動者，不另外跳
    if (g.phase !== 'legEnd') return false;
    g.bets = []; g.tickets = freshTickets(); g.tiles = {};
    g.diceLeft = CAMELS.slice(); g.rolled = []; g.legResult = null;
    g.legRoll = g.coins.map(function () { return 0; }); g.legTile = g.coins.map(function () { return 0; });
    g.leg++; g.phase = 'play';
    setEvent(g, { type: 'leg', leg: g.leg });
    return true;
  }

  function tileLegal(g, p, pos, dir) { // 不含 turn/phase 檢查（think 也用）
    if ((dir !== 1 && dir !== -1) || pos % 1 || pos < 2 || pos > TRACK - 1) return false;
    if (g.stacks[String(pos)] && g.stacks[String(pos)].length) return false; // 該格有駱駝
    if (g.tiles[String(pos)]) return false;                                  // 該格已有板塊
    return [pos - 1, pos + 1].every(function (q) {                            // 相鄰格無別人板塊（自己舊的排除）
      var t = g.tiles[String(q)];
      return !t || t.p === p;
    });
  }
  function tile(g, p, pos, dir) { // 放／移自己的板塊（每人同時一塊，移動算一次行動）
    if (!canAct(g, p) || !tileLegal(g, p, pos, dir)) return false;
    for (var k in g.tiles) if (g.tiles[k].p === p) delete g.tiles[k];
    g.tiles[String(pos)] = { p: p, dir: dir };
    setEvent(g, { type: 'tile', p: p, pos: pos, dir: dir });
    advance(g); return true;
  }

  function guess(g, p, kind, camel) { // 猜冠軍／墊底：五隻駱駝每隻冠軍、墊底各可押一次，可多次押不同駱駝（同駱駝冠軍＋墊底各一次也可以）
    if (!canAct(g, p) || (kind !== 'champ' && kind !== 'loser') || !isNormal(camel)) return false;
    var list = g[kind];
    if (list.some(function (b) { return b.p === p && b.camel === camel; })) return false; // 同一組合不可重複押
    list.push({ p: p, camel: camel });
    setEvent(g, { type: 'guess', p: p, kind: kind }); // 不放 camel，避免 event 進 view 洩漏
    advance(g); return true;
  }

  /* ---------- 給大家看的：猜測只露是誰押的（final 才全露），seed 不給（會被算出骰子） ---------- */
  function view(g) {
    var mask = function (list) {
      return g.phase === 'final' ? clone(list) : list.map(function (b) { return { p: b.p }; });
    };
    return clone({
      n: g.n, phase: g.phase, leg: g.leg, turn: g.turn, ply: g.ply, coins: g.coins,
      stacks: g.stacks, diceLeft: g.diceLeft, rolled: g.rolled, tickets: g.tickets,
      bets: g.bets, tiles: g.tiles, champ: mask(g.champ), loser: mask(g.loser),
      legResult: g.legResult, final: g.final, lastEvent: g.lastEvent, ranking: ranking(g)
    });
  }

  /* ---------- 電腦：蒙地卡羅模擬本段剩餘骰子，估領先／第二／墊底機率與落點次數 ----------
     只用公開資訊＋自己的猜測（不看別人押哪隻、不動 g.seed）。 */
  function simulate(g, sims) {
    /* 輕量狀態：格號索引陣列＋駱駝位置表，移動規則與 moveOnStacks 相同但不掃全場找駱駝 */
    var lead = {}, second = {}, last = {}, landings = {};
    NORMAL.forEach(function (c) { lead[c] = 0; second[c] = 0; last[c] = 0; });
    var baseStacks = [], basePos = {}, tilesArr = [];
    Object.keys(g.stacks).forEach(function (k) {
      baseStacks[Number(k)] = g.stacks[k];
      g.stacks[k].forEach(function (c) { basePos[c] = Number(k); });
    });
    Object.keys(g.tiles).forEach(function (k) { tilesArr[Number(k)] = g.tiles[k]; });
    for (var s = 0; s < sims; s++) {
      var stacks = [], pos = {}, i, j, tmp;
      for (i = 0; i < baseStacks.length; i++) if (baseStacks[i]) stacks[i] = baseStacks[i].slice();
      for (i = 0; i < CAMELS.length; i++) pos[CAMELS[i]] = basePos[CAMELS[i]];
      var dice = g.diceLeft.slice();
      for (i = dice.length - 1; i > 0; i--) { // 洗牌：剩餘骰子的擲出順序隨機
        j = Math.floor(Math.random() * (i + 1)); tmp = dice[i]; dice[i] = dice[j]; dice[j] = tmp;
      }
      for (var d = 0; d < dice.length; d++) {
        var camel = dice[d], from = pos[camel], stack = stacks[from];
        var carried = stack.splice(stack.indexOf(camel));
        if (!stack.length) stacks[from] = undefined;
        var value = 1 + Math.floor(Math.random() * 3);
        var land = isCrazy(camel) ? Math.max(0, from - value) : from + value;
        if (land >= 2 && land <= TRACK - 1) landings[land] = (landings[land] || 0) + 1;
        var tile = tilesArr[land], to = land, onTop = !isCrazy(camel);
        if (tile) { to = land + tile.dir; } /* 踩板只改落點格，不改上下：正常在上、逆行在下 */
        var dest = stacks[to];
        if (!dest) stacks[to] = carried;
        else if (onTop) dest.push.apply(dest, carried);
        else stacks[to] = carried.concat(dest);
        for (i = 0; i < carried.length; i++) pos[carried[i]] = to;
        if (to > TRACK && carried.some(isNormal)) break; // 有人衝線就停在當下名次結算
      }
      var rank = NORMAL.slice().sort(function (a, b) {
        return pos[b] - pos[a] || stacks[pos[b]].indexOf(b) - stacks[pos[a]].indexOf(a);
      });
      lead[rank[0]]++; second[rank[1]]++; last[rank[4]]++;
    }
    var prob = function (m) { var o = {}; NORMAL.forEach(function (c) { o[c] = m[c] / sims; }); return o; };
    Object.keys(landings).forEach(function (k) { landings[k] /= sims; }); // 每格期望被踩次數
    return { lead: prob(lead), second: prob(second), last: prob(last), landings: landings };
  }

  function think(g, p, level) {
    level = normLevel(level);
    var sims = level === 'hard' ? 900 : level === 'normal' ? 400 : 120;
    var noise = level === 'hard' ? 0.02 : level === 'normal' ? 0.3 : 2.2;
    var sim = simulate(g, sims), rank = ranking(g), leader = rank[0], leaderPos = posOf(g, leader);
    var cands = [{ act: { type: 'roll' }, score: 1 }]; // 擲骰期望 +1
    NORMAL.forEach(function (c) { // 下注期望：領先得票面、第二得 1、其他 -1
      if (!g.tickets[c].length) return;
      var v = g.tickets[c][0], pl = sim.lead[c], ps = sim.second[c];
      cands.push({ act: { type: 'bet', camel: c }, score: pl * v + ps * 1 - (1 - pl - ps) });
    });
    var progress = Math.max(0, Math.min(1, leaderPos / TRACK)); // 越接近終點，領先／墊底機率越能代表冠軍／墊底
    [['champ', sim.lead], ['loser', sim.last]].forEach(function (pair) {
      var kind = pair[0], probs = pair[1];
      var mine = g[kind].filter(function (b) { return b.p === p; }).map(function (b) { return b.camel; });
      var pool = NORMAL.filter(function (c) { return mine.indexOf(c) < 0; }); // 已押過的組合不再押，其餘可繼續押
      if (!pool.length) return;
      var best = pool.reduce(function (a, c) { return probs[c] > probs[a] ? c : a; }, pool[0]);
      var prob = probs[best] * progress + 0.2 * (1 - progress); // 早期往平均 1/5 收縮
      var pay = GUESS_PAY[Math.min(g[kind].length, GUESS_PAY.length - 1)]; // 押注順序越後面賠越少
      var ev = prob * pay - (1 - prob) - (1 - progress) * 1.5; // 減等待價值：晚點押看得更準
      cands.push({ act: { type: 'guess', kind: kind, camel: best }, score: ev });
    });
    var ownTilePos = -1;
    for (var k in g.tiles) if (g.tiles[k].p === p) ownTilePos = Number(k);
    var myBets = g.bets.filter(function (b) { return b.p === p; }).map(function (b) { return b.camel; });
    for (var pos = 2; pos <= TRACK - 1; pos++) [1, -1].forEach(function (dir) {
      if (!tileLegal(g, p, pos, dir)) return;
      var score = (sim.landings[pos] || 0) - 0.15; // 被踩一次主人 +1，扣一點行動成本
      if (ownTilePos >= 0) score -= (sim.landings[ownTilePos] || 0) + 0.45; // 移走舊板塊要放棄它的期望、也防一直搬
      var ahead = pos > leaderPos && pos <= leaderPos + 3;
      if (ahead && dir === -1 && myBets.indexOf(leader) < 0) score += 0.3; // 減速板擋領先（自己沒押它）
      if (dir === 1 && myBets.some(function (c) { var cp = posOf(g, c); return pos > cp && pos <= cp + 3; })) score += 0.3; // 加速板幫自己押的
      cands.push({ act: { type: 'tile', pos: pos, dir: dir }, score: score });
    });
    if (level === 'easy' && Math.random() < 0.35) { // 簡單：偶爾亂選一個合法行動（擲骰權重高一點）
      var pool = cands.map(function (c) { return c.act; }).concat([{ type: 'roll' }, { type: 'roll' }]);
      return pool[Math.floor(Math.random() * pool.length)];
    }
    var bestCand = null;
    cands.forEach(function (c) {
      var s = c.score + (Math.random() - 0.5) * noise;
      if (!bestCand || s > bestCand.s) bestCand = { act: c.act, s: s };
    });
    return bestCand.act;
  }

  function apply(g, p, act) {
    if (!act || typeof act !== 'object') return false;
    if (act.type === 'bet') return bet(g, p, act.camel);
    if (act.type === 'roll') return roll(g, p);
    if (act.type === 'tile') return tile(g, p, act.pos, act.dir);
    if (act.type === 'guess') return guess(g, p, act.kind, act.camel);
    return false;
  }
  function auto(g, p) { return roll(g, p); } // 時間到代打：擲骰永遠合法

  /* ---------- 排行榜 ---------- */
  function record(g, who, ts) { // 整局玩完才算；who 可給名稱陣列或 {name, avatar, ai} 陣列，篩選交給呼叫端
    if (g.phase !== 'final' || !Array.isArray(who)) return null;
    var names = who.map(function (w) { return typeof w === 'string' ? w : (w && w.name) || ''; });
    return { game: 'camel', ts: ts || 0, winner: g.final.winner, coins: g.final.coins.slice(), who: names, order: g.final.order.slice() };
  }

  return {
    CAMELS: CAMELS, NORMAL: NORMAL, CRAZY: CRAZY, NAMES: NAMES, COLORS: COLORS,
    MAX: MAX, MIN: MIN, TRACK: TRACK, LEVELS: LEVELS, TICKETS: TICKETS, GUESS_PAY: GUESS_PAY,
    normLevel: normLevel, rand: rand, shuffled: shuffled, newGame: newGame,
    ranking: ranking, posOf: posOf, heightOf: heightOf,
    bet: bet, roll: roll, tile: tile, guess: guess, nextLeg: nextLeg,
    view: view, think: think, auto: auto, apply: apply, record: record
  };
});
