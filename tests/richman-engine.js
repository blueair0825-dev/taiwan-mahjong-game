/* 地產大亨引擎測試：node tests/richman-engine.js */
'use strict';
var E = require('../richman-engine.js');
var pass = 0, fail = 0, failures = [];
function ok(cond, name) { if (cond) pass++; else { fail++; failures.push(name); console.log('✗ ' + name); } }
function eq(a, b, name) { ok(JSON.stringify(a) === JSON.stringify(b), name + '（得到 ' + JSON.stringify(a) + '，期望 ' + JSON.stringify(b) + '）'); }
function clone(g) { return JSON.parse(JSON.stringify(g)); }
function tileIdx(g, pred) { for (var i = 0; i < g.tiles.length; i++) if (pred(g.tiles[i], i)) return i; return -1; }
function landIdx(g, nth) { var c = 0; for (var i = 0; i < g.tiles.length; i++) if (g.tiles[i].type === 'land' && c++ === nth) return i; return -1; }

/* 構造局面：2 人小圖開局後手動補 2 個座位（測 4 座位情境），清掉隨機狀態方便逐項測 */
function setup(seed) {
  var g = E.newGame({ players: [{ name: '甲', avatar: 'handsome', ai: 0 }, { name: '乙', avatar: 'beauty', ai: 0 }], rounds: 15, seed: seed || 12345 });
  ['張飛', '關公'].forEach(function (name) { g.players.push({ name: name, avatar: 'handsome', ai: 2, bot: false, cash: 15000, pos: 0, cards: [], god: null, jail: 0, hospital: 0, turtle: false, bankrupt: false, assets: 0, deposit: 0, loan: 0 }); });
  g.n = 4; g.playerCount = 4; g.diceCount = 2; g.startCash = 15000; g.bankEnabled = true; // fixture 有銀行
  g.tiles[8] = { type: 'bank', name: '銀行', district: -1, districtName: '', price: 0, owner: -1, level: 0, sealed: 0, buildCosts: [] }; // fixture 冒充4人局：還原銀行格（2人正式局無銀行） // 補成4座位，骰子照4人預設2顆 // setup 手動補座位並把每人現金重置 15000，守恆基準照此
  g.order = [0, 1, 2, 3]; g.turnIdx = 0; g.turn = 0; g.round = 1; g.phase = 'roll';
  g.pending = null; g.doubles = 0; g.extraRolls = 0; g.godsOnMap = []; g.roadblocks = []; g.log = [];
  E.GODS.forEach(function (t) { g.godCooldown[t] = 99; }); // 測試中不自動生神明（專測時再開）
  g.players.forEach(function (p, i) { p.cash = 15000; p.deposit = 0; p.loan = 0; p.pos = 0; p.cards = []; p.god = null; p.jail = 0; p.hospital = 0; p.turtle = false; p.bankrupt = false; });
  g.bankFlow = 0;
  return g;
}
function give(g, seat, card) { g.players[seat].cards.push(card); }
/* 用遙控骰子把 seat 移到 target 格（先把位置設在 target 前2格，避免路過干擾） */
function moveTo(g, seat, target) {
  var n = g.tiles.length;
  g.turn = seat; g.turnIdx = g.order.indexOf(seat); g.phase = 'roll'; g.pending = null;
  g.players[seat].pos = (target - 2 + n) % n;
  give(g, seat, 'dice');
  var r = E.apply(g, seat, { type: 'card', card: 'dice', steps: 2 });
  if (!r.ok) throw new Error('moveTo 失敗 ' + JSON.stringify(r));
  return r;
}
function forceDice(g, seat, d1, d2) { // 搜種子強制下一擲點數
  g.turn = seat; g.turnIdx = g.order.indexOf(seat); g.phase = 'roll';
  for (var s = 0; s < 200000; s++) {
    var c = clone(g); c.seed = s;
    var r = E.apply(c, seat, { type: 'roll' });
    var dev = r.ok && r.events.filter(function(e){return e.type==='dice';})[0]; if (dev && dev.dice[0] === d1 && dev.dice[1] === d2) { g.seed = s; return E.apply(g, seat, { type: 'roll' }); }
  }
  throw new Error('找不到骰子種子 ' + d1 + ',' + d2);
}
function forceEvent(g, seat, target, type, id) { // 移到 target 格並強制機會/命運抽到指定 id
  var n = g.tiles.length;
  g.turn = seat; g.turnIdx = g.order.indexOf(seat); g.phase = 'roll'; g.pending = null;
  g.players[seat].pos = (target - 2 + n) % n;
  give(g, seat, 'dice');
  for (var s = 0; s < 200000; s++) {
    var c = clone(g); c.seed = s;
    var r = E.apply(c, seat, { type: 'card', card: 'dice', steps: 2 });
    if (r.ok && r.events.some(function (e) { return e.type === type && e.id === id; })) { g.seed = s; return E.apply(g, seat, { type: 'card', card: 'dice', steps: 2 }); }
  }
  throw new Error('找不到事件種子 ' + type + ' ' + id);
}
function cashSum(g) { return g.players.reduce(function (s, p) { return s + p.cash; }, 0); }
function conserved(g) { return cashSum(g) + g.players.reduce(function (a, p) { return a + (p.deposit || 0); }, 0) === g.players.length * (g.startCash || 15000) + g.bankFlow; }

/* ---------- 地圖 ---------- */
(function () {
  [[2, 16, 11], [3, 24, 19], [4, 32, 27]].forEach(function (cfg) {
    var players = []; for (var i = 0; i < cfg[0]; i++) players.push({ name: 'P' + i, ai: 0 });
    var g = E.newGame({ players: players, rounds: 15, seed: 7 });
    var count = {}; g.tiles.forEach(function (t) { count[t.type] = (count[t.type] || 0) + 1; });
    ok(g.tiles.length === cfg[1], cfg[0] + '人地圖 ' + cfg[1] + ' 格');
    ok(count.land === cfg[2], cfg[0] + '人土地 ' + cfg[2] + ' 塊（特殊 ' + (cfg[1] - cfg[2]) + ' 格）');
    ['start', 'chance', 'fate', 'police'].forEach(function (type) {
      ok(count[type] >= 1, cfg[0] + '人地圖有 ' + type + ' 格');
    });
    ok(!count.bank && count.chance === 1 && count.fate === 1, cfg[0] + '人預設無銀行、機會一格、命運一格');
    ok(!count.card && !count.crash && !count.tax, cfg[0] + '人地圖沒有卡片/車禍/稅務格（全改土地）');
    var specialPos = g.tiles.map(function (t, i) { return t.type === 'land' ? null : i + ':' + t.type; }).filter(Boolean);
    eq(specialPos, { 2: ['0:start', '2:chance', '6:fate', '9:shop', '12:police'],
      3: ['0:start', '2:chance', '8:fate', '14:shop', '18:police'],
      4: ['0:start', '2:chance', '8:fate', '18:shop', '26:police'] }[cfg[0]],
      cfg[0] + '人特殊格：機會一格、預設無銀行');
    var lands = g.tiles.filter(function (t) { return t.type === 'land'; });
    var names = lands.map(function (t) { return t.name; });
    ok(new Set(names).size === names.length, cfg[0] + '人地名不重複');
    ok(lands.every(function (t) { return t.price >= 800 && t.price <= 3200; }), cfg[0] + '人地價 800-3200');
    var max = lands.reduce(function (a, t) { return t.price > a.price ? t : a; });
    ok(max.name === '信義101' && max.price === 3200, cfg[0] + '人 101 最貴 3200');
    var districts = {};
    lands.forEach(function (t) { districts[t.district] = (districts[t.district] || 0) + 1; });
    ok(Object.keys(districts).every(function (d) { return districts[d] >= 2 && districts[d] <= 3; }),
      cfg[0] + '人每區 2-3 塊（' + Object.keys(districts).map(function (d) { return districts[d]; }).join('/') + '）');
    ok(g.players.length === cfg[0] && g.n === cfg[0] && g.order.length === cfg[0], cfg[0] + '人總座位就是 ' + cfg[0] + ' 個');
  });
  var g2 = E.newGame({ players: [{ name: '甲', ai: 0 }, { name: '乙', ai: 0 }], seed: 3 });
  ok(g2.players.length === 2, '2 人開局只有 2 個座位、不補滿 4 人');
  ok(g2.players.every(function (p) { return p.cash === 15000 && p.cards.length === 1; }), '2人起始 $15,000、每人 1 張卡');
  // 初始資金：預設依人數、可自訂、防呆夾範圍/空值回預設
  [[2, 15000], [3, 30000], [4, 45000]].forEach(function (cfg) {
    var ps = []; for (var i = 0; i < cfg[0]; i++) ps.push({ name: 'P' + i, ai: 2 });
    var gg = E.newGame({ players: ps, rounds: 15, seed: 3 });
    ok(gg.startCash === cfg[1] && gg.players.every(function (p) { return p.cash === cfg[1]; }), cfg[0] + '人預設初始資金 $' + cfg[1]);
  });
  var gCustom = E.newGame({ players: [{ name: '甲', ai: 0 }, { name: '乙', ai: 2 }], rounds: 15, seed: 3, startCash: 45000 });
  ok(gCustom.startCash === 45000 && gCustom.players[0].cash === 45000, '自訂初始資金 $45,000 生效');
  eq([E.normStartCash('', 2), E.normStartCash(null, 3), E.normStartCash('abc', 4), E.normStartCash(100, 2), E.normStartCash(999999, 4), E.normStartCash(12345.9, 2)],
     [15000, 30000, 45000, 5000, 200000, 12345], '初始資金防呆：空值回預設、夾 $5,000–$200,000、取整數');
  // 骰子顆數：預設依人數、可自選、1顆無同點再擲
  eq([E.defaultDiceCount(2), E.defaultDiceCount(3), E.defaultDiceCount(4), E.normDiceCount(1, 4), E.normDiceCount(2, 2), E.normDiceCount(9, 2), E.normDiceCount(undefined, 3)],
     [1, 2, 2, 1, 2, 1, 2], '骰子預設 2人1顆、3/4人2顆，壞值回預設');
  var gDice1 = E.newGame({ players: [{ name: '甲', ai: 0 }, { name: '乙', ai: 2 }], rounds: 15, seed: 7 });
  ok(gDice1.diceCount === 1, '2人開局預設 1 顆骰子');
  var gDice2 = E.newGame({ players: [{ name: '甲', ai: 0 }, { name: '乙', ai: 2 }], rounds: 15, seed: 7, diceCount: 2 });
  ok(gDice2.diceCount === 2, '2人可自選 2 顆骰子');
  // 物價指數：每10回合漲一成，地價/蓋房/過路費跟著漲，公告事件
  var gInf = E.newGame({ players: [{ name: '甲', ai: 2 }, { name: '乙', ai: 2 }], rounds: 0, seed: 5 });
  var landI = gInf.tiles.findIndex(function (t) { return t.type === 'land'; });
  gInf.tiles[landI].owner = 1;
  eq([1, 10, 11, 20, 21, 31].map(function (r) { gInf.round = r; return E.priceIndexPct(gInf); }), [100, 100, 110, 110, 121, 133], '物價指數第1-10回合100、11回合110、21回合121、31回合133');
  gInf.round = 1; var rent1 = E.rentOf(gInf, landI, 0), price1 = E.priceOf(gInf, gInf.tiles[landI]), build1 = E.buildCostOf(gInf.tiles[landI], gInf);
  gInf.round = 11;
  ok(E.priceOf(gInf, gInf.tiles[landI]) > price1 && E.buildCostOf(gInf.tiles[landI], gInf) > build1 && E.rentOf(gInf, landI, 0) > rent1, '第11回合物價110：地價/蓋房費/過路費都漲');
  var gInf2 = E.newGame({ players: [{ name: '甲', ai: 2 }, { name: '乙', ai: 2 }], rounds: 0, seed: 9 });
  var sawInflation = false, guardI = 0;
  while (gInf2.round < 12 && gInf2.phase !== 'over' && guardI++ < 500) {
    var rI = E.apply(gInf2, gInf2.turn, E.think(gInf2, gInf2.turn, 2));
    if (rI.events && rI.events.some(function (e) { return e.type === 'inflation' && e.index === 110; })) sawInflation = true;
  }
  ok(sawInflation, '跨到第11回合發 inflation 公告事件（指數110）');
  var diceOk = true, noExtra = true;
  for (var ds = 0; ds < 60; ds++) {
    var gd1 = E.newGame({ players: [{ name: '甲', ai: 0 }, { name: '乙', ai: 2 }], rounds: 15, seed: ds });
    gd1.turn = 0; gd1.phase = 'roll'; gd1.players[0].cards = [];
    var dr = E.apply(gd1, 0, { type: 'roll' });
    var dev = dr.events.filter(function (e) { return e.type === 'dice'; })[0];
    if (!dev || dev.dice.length !== 1 || dev.steps < 1 || dev.steps > 6 || dev.doubles) diceOk = false;
    if (gd1.doubles !== 0 || (gd1.extraRolls !== 0 && !dr.events.some(function (e) { return e.type === 'extraRoll' && e.reason === 'chance'; }))) noExtra = false; // 機會再擲不算同點
  }
  ok(diceOk, '1顆骰子：只擲 1 顆、步數 1-6、永不同點');
  ok(noExtra, '1顆骰子：沒有同點再擲、doubles 不累計（機會再擲除外）');
  var gd2 = E.newGame({ players: [{ name: '甲', ai: 0 }, { name: '乙', ai: 2 }, { name: '丙', ai: 2 }], rounds: 15, seed: 11 });
  ok(gd2.diceCount === 2, '3人開局預設 2 顆骰子');
  gd2.turn = 0; gd2.phase = 'roll';
  var dev2 = E.apply(gd2, 0, { type: 'roll' }).events.filter(function (e) { return e.type === 'dice'; })[0];
  ok(dev2 && dev2.dice.length === 2 && dev2.steps >= 2 && dev2.steps <= 12, '2顆骰子：步數 2-12');
  // 遙控骰子步數跟顆數（1顆局 1-6 步）
  var gd3 = E.newGame({ players: [{ name: '甲', ai: 0 }, { name: '乙', ai: 2 }], rounds: 15, seed: 5 });
  gd3.turn = 0; gd3.phase = 'roll'; gd3.players[0].pos = 0; gd3.players[0].cards = ['dice']; // 開局隨機站位先歸零測步數
  ok(E.apply(gd3, 0, { type: 'card', card: 'dice', steps: 6 }).ok && gd3.players[0].pos === 6, '1顆局遙控骰子指定1-6步');
  // 集區進度
  var gd = E.newGame({ players: [{ name: '甲', ai: 0 }, { name: '乙', ai: 2 }], rounds: 15, seed: 5 });
  var d0 = gd.tiles.filter(function (t) { return t.type === 'land' && t.district === 0; });
  d0[0].owner = 0; if (d0[1]) d0[1].owner = 0;
  var prog = E.districtProgress(gd, d0[0], 0);
  ok(prog.total === d0.length && prog.mine === Math.min(2, d0.length) && prog.complete === (d0.length <= 2), '集區進度 mine/total 正確');
  d0.forEach(function (t) { t.owner = 0; });
  ok(E.districtProgress(gd, d0[0]).complete && E.districtComplete(gd, d0[0]), '集滿同區 complete');
  var rentFullD = E.rentOf(gd, gd.tiles.indexOf(d0[0]), 1);
  d0[d0.length - 1].owner = -1;
  ok(rentFullD === E.rentOf(gd, gd.tiles.indexOf(d0[0]), 1) * 2, '集滿過路費×2、未集滿不加倍');
  ok(g2.godsOnMap.length === 2 && g2.godsOnMap[0].type !== g2.godsOnMap[1].type, '開局地圖上 2 位不同神明');
  eq(clone(E.newGame({ players: [{ name: '甲', ai: 0 }, { name: '乙', ai: 0 }], seed: 42 })),
     clone(E.newGame({ players: [{ name: '甲', ai: 0 }, { name: '乙', ai: 0 }], seed: 42 })), '同種子開局相同（可重現，含抓位）');
  var orders = {};
  for (var s = 0; s < 100; s++) orders[E.newGame({ players: [{ name: '甲', ai: 0 }, { name: '乙', ai: 0 }, { name: '丙', ai: 0 }, { name: '丁', ai: 0 }], seed: s }).order.join(',')] = 1;
  ok(Object.keys(orders).length > 10, '抓位順序隨機（100 種子 ' + Object.keys(orders).length + ' 種）');
  ok(E.CHANCE.length === 12 && E.FATE.length === 12 && E.CARDS.length === 14, '機會12/命運12/卡片14（含飛彈）');
})();

/* ---------- 買地/蓋房/過路費/集區 ---------- */
(function () {
  var g = setup(), li = landIdx(g, 2), t = g.tiles[li];
  var r = moveTo(g, 0, li);
  ok(g.phase === 'act' && g.pending && g.pending.kind === 'buy', '停空地進待買選擇');
  ok(r.events.some(function (e) { return e.type === 'move' && e.path.length === 2; }), 'move 事件含 path 逐格');
  var before = g.players[0].cash;
  ok(E.apply(g, 0, { type: 'buy' }).ok && t.owner === 0 && g.players[0].cash === before - t.price, '買地扣地價、地主登記');
  ok(conserved(g), '買地後錢守恆');
  // 別人停到付過路費
  var rent = E.rentOf(g, li, 1);
  ok(rent === Math.round(t.price * 0.15 / 10) * 10, '空地過路費約地價1.5成（' + rent + '）');
  var c0 = g.players[0].cash, c1 = g.players[1].cash;
  moveTo(g, 1, li);
  ok(g.players[1].cash === c1 - rent && g.players[0].cash === c0 + rent, '過路費自動付給地主');
  // 自己停到蓋房
  moveTo(g, 0, li);
  ok(g.pending && g.pending.kind === 'upgrade', '停自己地進待蓋房');
  var cost = g.pending.cost;
  ok(cost >= 500 && cost <= 1500, '蓋房一級 500-1500（' + cost + '）');
  ok(E.apply(g, 0, { type: 'upgrade' }).ok && t.level === 1, '蓋房升一級');
  ok(E.rentOf(g, li, 1) > rent, '蓋房後過路費提高');
  // 集滿一區加倍
  var district = t.district;
  g.tiles.forEach(function (x) { if (x.type === 'land' && x.district === district) x.owner = 0; });
  var rentFull = E.rentOf(g, li, 1);
  g.tiles.forEach(function (x, i) { if (x.type === 'land' && x.district === district && i !== li) x.owner = -1; });
  ok(rentFull === E.rentOf(g, li, 1) * 2, '集滿一區過路費加倍');
  // 旅館封頂（第4級）
  t.level = 4;
  var idx101 = tileIdx(g, function (x) { return x.name === '信義101'; });
  g.tiles[idx101].owner = 1; g.tiles[idx101].level = 4;
  ok(E.rentOf(g, idx101, 0) === 4800, '101旅館過路費 4800（物價100）');
  // decline / 不合法行動不改狀態
  var g2 = setup(); moveTo(g2, 0, landIdx(g2, 1));
  ok(E.apply(g2, 0, { type: 'decline' }).ok && g2.tiles[landIdx(g2, 1)].owner === -1, 'decline 不買');
  var snap = JSON.stringify(g2);
  ok(!E.apply(g2, 0, { type: 'buy' }).ok && JSON.stringify(g2) === snap, '無 pending 買地拒絕且不改狀態');
  ok(!E.apply(g2, 1, { type: 'end' }).ok, '不是你的回合拒絕');
  // 買地＋蓋一級
  var gbb = setup(), libb = landIdx(gbb, 3);
  moveTo(gbb, 0, libb);
  var bbCost = gbb.pending.buildCost, bbCash = gbb.players[0].cash;
  ok(bbCost >= 500 && bbCost <= 1500, '待買含蓋一級費用 ' + bbCost);
  var rbb = E.apply(gbb, 0, { type: 'buy', build: true });
  ok(rbb.ok && gbb.tiles[libb].owner === 0 && gbb.tiles[libb].level === 1 &&
     gbb.players[0].cash === bbCash - gbb.tiles[libb].price - bbCost, '買地＋蓋一級扣總價、直接一級');
  ok(rbb.events.some(function (e) { return e.type === 'build' && e.reason === 'buyBuild' && e.level === 1; }), '買地蓋房事件卡 reason=buyBuild');
  // 福神買地蓋房半價
  var gbf = setup(), libf = landIdx(gbf, 3);
  gbf.players[0].god = { type: 'fortune', left: 5 };
  moveTo(gbf, 0, libf);
  ok(gbf.pending.buildCost === Math.round(E.buildCostOf(gbf.tiles[libf]) / 2 / 10) * 10, '福神買地蓋房半價');
  // 現金只夠買地不夠蓋房：buy+build 拒絕、只買地可以
  var gbp = setup(), libp = landIdx(gbp, 3);
  moveTo(gbp, 0, libp);
  gbp.players[0].cash = gbp.tiles[libp].price + 100;
  ok(!E.apply(gbp, 0, { type: 'buy', build: true }).ok && gbp.tiles[libp].owner === -1, '現金不夠總價買地蓋房拒絕');
  ok(E.apply(gbp, 0, { type: 'buy' }).ok && gbp.tiles[libp].level === 0, '只買地照常');
})();

/* ---------- 過起點/雙骰同點/連三次 ---------- */
(function () {
  var g = setup();
  g.players[0].pos = g.tiles.length - 1; g.turn = 0; g.phase = 'roll';
  give(g, 0, 'dice');
  var c = g.players[0].cash, cards = g.players[0].cards.length;
  E.apply(g, 0, { type: 'card', card: 'dice', steps: 2 }); // 經過起點停第1格
  ok(g.players[0].cash === c + 2250, '過起點領初始資金15%（15000→$2,250）');
  ok(g.players[0].cards.length === cards, '過起點抽1張（用掉遙控骰子後張數不變）');
  g.players[0].cards = Array(10).fill('free');
  g.players[0].pos = g.tiles.length - 2;
  forceDice(g, 0, 1, 2); // 經過起點
  ok(g.players[0].cards.length === 10, '滿手10張過起點不抽');

  var g2 = setup();
  forceDice(g2, 0, 2, 2); // 停機會格，不觸發銀行暫停
  ok(g2.phase === 'act' && g2.extraRolls === 1, '同點再擲（extraRolls=1）');
  E.apply(g2, 0, { type: 'end' });
  ok(g2.turn === 0 && g2.phase === 'roll', '結束後同人再擲、回合不換');
  var g3 = setup(); g3.doubles = 2;
  forceDice(g3, 0, 2, 2);
  ok(g3.players[0].jail === 2 && g3.extraRolls === 0 && g3.tiles[g3.players[0].pos].type === 'police', '連三次同點進監獄（棋子移到警察局格）');
})();

/* ---------- 神明五位 ---------- */
(function () {
  // 財神：過路費全免＋過起點雙倍
  var g = setup(), li = landIdx(g, 2);
  g.tiles[li].owner = 1; g.tiles[li].level = 3;
  g.players[0].god = { type: 'wealth', left: 5 };
  var c = g.players[0].cash; moveTo(g, 0, li);
  ok(g.players[0].cash === c, '財神過路費全免');
  g.turn = 0; g.turnIdx = 0; g.players[0].pos = g.tiles.length - 1; g.phase = 'roll'; g.pending = null; give(g, 0, 'dice');
  E.apply(g, 0, { type: 'card', card: 'dice', steps: 2 });
  ok(g.players[0].cash === c + 4500, '財神過起點雙倍 $4,500');
  // 窮神：過路費雙倍＋過起點沒獎金
  var g2 = setup(), li2 = landIdx(g2, 2);
  g2.tiles[li2].owner = 1;
  g2.players[0].god = { type: 'poor', left: 5 };
  var rentPoor = E.rentOf(g2, li2, 0);
  g2.players[0].god = null; var rentNormal = E.rentOf(g2, li2, 0);
  g2.players[0].god = { type: 'poor', left: 5 };
  ok(Math.abs(rentPoor - rentNormal * 2) <= 10, '窮神過路費雙倍（捨入到10）');
  var c2 = g2.players[0].cash; moveTo(g2, 0, li2);
  ok(g2.players[0].cash === c2 - rentPoor, '窮神實付雙倍租');
  g2.players[0].pos = g2.tiles.length - 1; g2.phase = 'roll'; g2.pending = null; give(g2, 0, 'dice');
  var c2b = g2.players[0].cash;
  E.apply(g2, 0, { type: 'card', card: 'dice', steps: 2 });
  ok(g2.players[0].cash === c2b, '窮神過起點沒獎金');
  // 福神：蓋房半價＋回合開始抽卡＋命運改機會
  var g3 = setup(), li3 = landIdx(g3, 4); // 避開移動經過銀行暫停
  g3.tiles[li3].owner = 0; g3.players[0].god = { type: 'fortune', left: 5 };
  moveTo(g3, 0, li3);
  ok(g3.pending && g3.pending.cost === Math.round(E.buildCostOf(g3.tiles[li3]) / 2 / 10) * 10, '福神蓋房半價');
  var fateIdx = tileIdx(g3, function (t) { return t.type === 'fate'; });
  var r3 = moveTo(g3, 0, fateIdx);
  ok(r3.events.some(function (e) { return e.type === 'fateToChance'; }) && r3.events.some(function (e) { return e.type === 'chance'; }), '福神踩命運改抽機會好事');
  var g3b = setup();
  g3b.players[1].god = { type: 'fortune', left: 5 };
  g3b.turn = 0; g3b.phase = 'act';
  E.apply(g3b, 0, { type: 'end' });
  ok(g3b.turn === 1 && g3b.players[1].cards.length === 1, '福神自己回合開始多抽一張卡');
  // 土地公：停別人/自己有主地自動免費蓋一級，空地不蓋
  var g4 = setup(), li4 = landIdx(g4, 3);
  g4.tiles[li4].owner = 1; g4.players[0].god = { type: 'land', left: 5 };
  moveTo(g4, 0, li4);
  ok(g4.tiles[li4].level === 1, '土地公停別人地自動免費蓋一級');
  var li4b = landIdx(g4, 2); // 避開經過銀行暫停
  moveTo(g4, 0, li4b);
  ok(g4.tiles[li4b].level === 0 && g4.pending && g4.pending.kind === 'buy', '土地公停空地不蓋（照常待買）');
  g4.tiles[li4].level = 4;
  moveTo(g4, 0, li4);
  ok(g4.tiles[li4].level === 4, '土地公旅館封頂不再蓋');
  // 衰神：請到遺失一半卡＋蓋房50%失敗錢照扣
  var g5 = setup();
  g5.players[0].cards = ['free', 'free', 'free', 'free'];
  g5.godsOnMap = [{ type: 'unlucky', pos: 3 }];
  g5.players[0].pos = 1; g5.turn = 0; g5.phase = 'roll'; give(g5, 0, 'dice');
  E.apply(g5, 0, { type: 'card', card: 'dice', steps: 2 }); // 路過/停3格請到衰神
  ok(g5.players[0].god && g5.players[0].god.type === 'unlucky', '停在神明同格請到神明');
  ok(g5.players[0].cards.length === 2, '衰神請到遺失一半卡（4→2，含用掉的遙控）');
  var li5 = landIdx(g5, 6); g5.tiles[li5].owner = 0;
  var failed = false;
  for (var s = 0; s < 50 && !failed; s++) {
    var c5 = clone(g5); c5.seed = s;
    moveTo(c5, 0, li5);
    var cashBefore = c5.players[0].cash, lvl = c5.tiles[li5].level;
    var rr = E.apply(c5, 0, { type: 'upgrade' });
    if (rr.events.some(function (e) { return e.type === 'buildFail'; })) {
      failed = true;
      ok(c5.tiles[li5].level === lvl && c5.players[0].cash < cashBefore, '衰神蓋房失敗錢照扣、等級不變');
    }
  }
  ok(failed, '衰神蓋房50%失敗可發生');
  // 搶神明：移動結束停同格
  var g6 = setup(), li6 = landIdx(g6, 7);
  g6.players[1].pos = li6; g6.players[1].god = { type: 'wealth', left: 3 };
  moveTo(g6, 0, li6);
  ok(g6.players[0].god && g6.players[0].god.type === 'wealth' && g6.players[0].god.left === 5 && !g6.players[1].god, '停同格搶走神明（剩餘重置5）');
  // 經過神明不附身、停同格才附身
  var g6b = setup(); g6b.godsOnMap = [{ type: 'wealth', pos: 5 }]; g6b.players[0].pos = 2; give(g6b, 0, 'dice');
  E.apply(g6b, 0, { type: 'card', card: 'dice', steps: 6 });
  ok(g6b.players[0].pos === 8 && !g6b.players[0].god && g6b.godsOnMap.length === 1, '經過神明格不附身、神明留在地圖');
  var g6c = setup(); g6c.godsOnMap = [{ type: 'wealth', pos: 5 }]; g6c.players[0].pos = 2; give(g6c, 0, 'dice');
  E.apply(g6c, 0, { type: 'card', card: 'dice', steps: 3 });
  ok(g6c.players[0].pos === 5 && g6c.players[0].god && g6c.players[0].god.type === 'wealth' && g6c.godsOnMap.length === 0, '停在神明同格附身');
  // 經過別人同格不搶神
  var g6d = setup(); g6d.players[1].pos = 5; g6d.players[1].god = { type: 'wealth', left: 3 }; g6d.players[0].pos = 2; give(g6d, 0, 'dice');
  E.apply(g6d, 0, { type: 'card', card: 'dice', steps: 6 });
  ok(g6d.players[0].pos === 8 && !g6d.players[0].god && g6d.players[1].god && g6d.players[1].god.type === 'wealth', '經過別人同格不搶神');
  // 附身到期：自己回合結束扣1
  var g7 = setup();
  g7.players[0].god = { type: 'wealth', left: 1 }; g7.turn = 0; g7.phase = 'act';
  E.apply(g7, 0, { type: 'end' });
  ok(!g7.players[0].god && g7.godCooldown.wealth === 3, '神明附身到期離身、冷卻3回合');
  // 新神取代舊神
  var g8 = setup();
  g8.players[0].god = { type: 'poor', left: 4 };
  g8.godsOnMap = [{ type: 'wealth', pos: 3 }];
  g8.players[0].pos = 1; give(g8, 0, 'dice');
  E.apply(g8, 0, { type: 'card', card: 'dice', steps: 2 });
  ok(g8.players[0].god.type === 'wealth' && g8.godCooldown.poor === 3, '新神明取代舊神明');
})();

/* ---------- 13 張卡 ---------- */
(function () {
  // dice 已在多處測；roadblock
  var g = setup();
  give(g, 0, 'roadblock');
  ok(E.apply(g, 0, { type: 'card', card: 'roadblock', pos: 5 }).ok, '路障卡放路障');
  ok(!E.apply(g, 0, { type: 'card', card: 'roadblock', pos: 5 }).ok, '路障重複格拒絕（且已無卡）');
  g.players[1].pos = 2; g.turn = 1; g.phase = 'roll'; give(g, 1, 'dice');
  E.apply(g, 1, { type: 'card', card: 'dice', steps: 6 });
  ok(g.players[1].pos === 5 && g.roadblocks.length === 0, '別人經過路障停在該格並移除');
  var g1b = setup();
  g1b.roadblocks = [{ pos: 5, owner: 0 }]; g1b.players[0].pos = 2; give(g1b, 0, 'dice');
  var r1b = E.apply(g1b, 0, { type: 'card', card: 'dice', steps: 6 });
  ok(g1b.players[0].pos === 5 && g1b.roadblocks.length === 0, '自己放的路障也擋自己、停該格並移除');
  ok(r1b.events.some(function (e) { return e.type === 'roadblockHit' && e.seat === 0 && e.owner === 0; }), '自己路障事件 owner=自己');
  // turtle
  var g2 = setup(); give(g2, 0, 'turtle');
  E.apply(g2, 0, { type: 'card', card: 'turtle', target: 1 });
  g2.turn = 1; g2.phase = 'roll'; g2.players[1].pos = 10;
  E.apply(g2, 1, { type: 'roll' });
  ok(g2.players[1].pos === 11 && g2.players[1].turtle === 2, '烏龜卡第一回合走1步、還剩2回合');
  // stay
  var g3 = setup(), bankIdx = tileIdx(g3, function (t) { return t.type === 'bank'; });
  moveTo(g3, 0, bankIdx);
  ok(g3.pending && g3.pending.kind === 'bankLoan', '停銀行進貸款選擇');
  E.apply(g3, 0, { type: 'decline' }); g3.turn = 0; g3.turnIdx = 0; g3.phase = 'act'; give(g3, 0, 'stay');
  ok(!E.apply(g3, 0, { type: 'card', card: 'stay' }).ok, '停留卡：移動後（act）不可用');
  g3.phase = 'roll';
  var rStayBank = E.apply(g3, 0, { type: 'card', card: 'stay' });
  ok(rStayBank.ok && !g3.pending && g3.turn === 1 && g3.players[0].pos === bankIdx, '停留卡：站在銀行原地停一回合、不觸發貸款、直接換人');
  // demolish / seal / deed
  var g4 = setup(), li = landIdx(g4, 4);
  g4.tiles[li].owner = 1; g4.tiles[li].level = 2; g4.tiles[li].buildCosts = [500, 500];
  give(g4, 0, 'demolish');
  E.apply(g4, 0, { type: 'card', card: 'demolish', tile: li });
  ok(g4.tiles[li].level === 1, '拆屋卡降一級');
  give(g4, 0, 'seal');
  E.apply(g4, 0, { type: 'card', card: 'seal', tile: li });
  ok(g4.tiles[li].sealed === 3, '查封卡封3回合');
  var c4 = g4.players[0].cash; moveTo(g4, 0, li);
  ok(g4.players[0].cash === c4, '查封期間不收租');
  var li2 = landIdx(g4, 5); g4.tiles[li2].owner = 1;
  g4.turn = 0; g4.phase = 'roll'; g4.players[0].pos = li2; give(g4, 0, 'deed');
  var c4a = g4.players[0].cash, c4b = g4.players[1].cash;
  E.apply(g4, 0, { type: 'card', card: 'deed', tile: li2 });
  ok(g4.tiles[li2].owner === 0 && g4.players[0].cash === c4a - g4.tiles[li2].price && g4.players[1].cash === c4b + g4.tiles[li2].price, '購地卡強買空地、付地價給原地主');
  ok(conserved(g4), '卡片交易後錢守恆');
  // free 自動消耗
  var g5 = setup(), li5 = landIdx(g5, 6);
  g5.tiles[li5].owner = 1; g5.tiles[li5].level = 3;
  give(g5, 0, 'free');
  ok(!E.apply(g5, 0, { type: 'card', card: 'free' }).ok, '免費卡不可手動用');
  var c5 = g5.players[0].cash; moveTo(g5, 0, li5);
  ok(g5.pending && g5.pending.kind === 'freeCard' && g5.players[0].cash === c5, '免費卡停別人地跳出問、還沒扣錢');
  ok(E.apply(g5, 0, { type: 'freeCard' }).ok && g5.players[0].cash === c5 && g5.players[0].cards.indexOf('free') < 0, '免費卡用了免租消耗');
  // equalize
  var g6 = setup();
  g6.players[0].cash = 1000; g6.players[1].cash = 9000; g6.players[2].cash = 5000; g6.players[3].cash = 5001;
  g6.bankFlow = cashSum(g6) - 60000;
  give(g6, 0, 'equalize');
  E.apply(g6, 0, { type: 'card', card: 'equalize' });
  ok(Math.max.apply(null, g6.players.map(function (p) { return p.cash; })) - Math.min.apply(null, g6.players.map(function (p) { return p.cash; })) <= 1, '均富卡全場現金平均');
  ok(conserved(g6), '均富後錢守恆（餘數分配）');
  // steal
  var g7 = setup();
  g7.players[1].cards = ['trap']; give(g7, 0, 'steal');
  E.apply(g7, 0, { type: 'card', card: 'steal', target: 1 });
  ok(g7.players[0].cards.indexOf('trap') >= 0 && g7.players[1].cards.length === 0, '搶奪卡搶到一張');
  // pardon（監獄段也測）/ sendgod / trap
  var g8 = setup();
  g8.players[0].god = { type: 'poor', left: 4 }; give(g8, 0, 'sendgod');
  E.apply(g8, 0, { type: 'card', card: 'sendgod', mode: 'send' });
  ok(!g8.players[0].god, '請神送神卡送走窮神');
  E.GODS.forEach(function (t) { g8.godCooldown[t] = 0; });
  give(g8, 0, 'sendgod');
  E.apply(g8, 0, { type: 'card', card: 'sendgod', mode: 'invite' });
  ok(g8.players[0].god && E.GOOD_GODS.indexOf(g8.players[0].god.type) >= 0, '請神送神卡請一位隨機好神');
  give(g8, 0, 'trap');
  g8.players[1].pos = 7;
  var trapRes = E.apply(g8, 0, { type: 'card', card: 'trap', target: 1 });
  var jailEv = trapRes.events.filter(function (e) { return e.type === 'jail'; })[0] || {};
  ok(g8.players[1].jail === 2 && g8.tiles[g8.players[1].pos].type === 'police',
    '陷害卡指定一人進監獄（棋子離開原地、移到警察局格）', { pos: g8.players[1].pos });
  ok(jailEv.reason === 'trap' && jailEv.by === 0 && jailEv.from === 7 && jailEv.to === g8.players[1].pos,
    '陷害事件帶 from/to/by（警車動畫與全桌同步用）', jailEv);
})();

/* ---------- 監獄/醫院 ---------- */
(function () {
  var g = setup(), policeIdx = tileIdx(g, function (t) { return t.type === 'police'; });
  moveTo(g, 0, policeIdx);
  ok(g.players[0].jail === 2, '踩警察格進監獄停2回合');
  E.apply(g, 0, { type: 'end' });
  // 繞一圈回 0：依序結束 1,2,3
  [1, 2, 3].forEach(function (s) { g.turn = s; g.phase = 'act'; g.pending = null; E.apply(g, s, { type: 'end' }); });
  ok(g.turn === 0 && g.phase === 'roll' && g.players[0].jail === 2, '監獄中輪到自己');
  var c = g.players[0].cash;
  var bailRes = E.apply(g, 0, { type: 'bail' });
  ok(!bailRes.ok && bailRes.error === 'noBail' && g.players[0].jail === 2 && g.players[0].cash === c, '監獄不能保釋：bail 被拒、不扣錢、照樣關');
  ok(E.legalActions(g, 0).indexOf('bail') < 0, 'legalActions 沒有 bail');
  ok(E.think(g, 0, 3).type !== 'bail', '電腦不會保釋');
  var g2 = setup();
  g2.players[0].jail = 2; g2.turn = 0; g2.phase = 'roll';
  E.apply(g2, 0, { type: 'roll' });
  ok(g2.players[0].jail === 1 && g2.turn === 1 && g2.phase === 'roll' && g2.players[0].pos === 0, '服刑一回合不移動、自動換人');
  var g3 = setup();
  g3.players[0].jail = 2; give(g3, 0, 'pardon');
  ok(E.apply(g3, 0, { type: 'pardon' }).ok && g3.players[0].jail === 0, '免罪卡出監獄');
  // 監獄中照收過路費
  var g4 = setup(), li = landIdx(g4, 3); // 避開經過銀行暫停
  g4.tiles[li].owner = 0; g4.players[0].jail = 2;
  var c4 = g4.players[0].cash; moveTo(g4, 1, li);
  ok(g4.players[0].cash > c4, '監獄中照收過路費');
  // 醫院只由命運事件觸發（沒有車禍格）
  var g5 = setup(), fateIdx5 = tileIdx(g5, function (t) { return t.type === 'fate'; });
  forceEvent(g5, 0, fateIdx5, 'fate', 'crash');
  ok(g5.players[0].hospital === 1, '命運車禍事件進醫院停1回合');
  g5.turn = 0; g5.phase = 'roll';
  var c5 = g5.players[0].cash;
  E.apply(g5, 0, { type: 'roll' });
  ok(g5.players[0].hospital === 0 && g5.players[0].cash === c5 - 500, '住院付醫藥 $500');
  var g6 = setup();
  g6.players[0].hospital = 1; give(g6, 0, 'pardon');
  var c6 = g6.players[0].cash;
  E.apply(g6, 0, { type: 'pardon' });
  ok(g6.players[0].hospital === 0 && g6.players[0].cash === c6, '免罪卡免住院與醫藥');
})();

/* ---------- 機會/命運/銀行 ---------- */
(function () {
  var g = setup(), chanceIdx = tileIdx(g, function (t) { return t.type === 'chance'; });
  var c = g.players[0].cash, handBefore = g.players[0].cards.length;
  var chanceRes = forceEvent(g, 0, chanceIdx, 'chance', 'invoice');
  ok(g.players[0].cash === c + 2000, '機會：發票 +2000');
  ok(g.players[0].cards.length === handBefore + 1 && chanceRes.events.some(function (e) { return e.type === 'cardDraw' && e.reason === 'chanceTile'; }),
    '停機會格先抽1張卡再抽機會事件');
  var gFull = setup(); gFull.players[0].cards = Array(10).fill('free');
  var fullRes = forceEvent(gFull, 0, chanceIdx, 'chance', 'invoice');
  ok(gFull.players[0].cards.length === 10 && fullRes.events.some(function (e) { return e.type === 'cardFull'; }), '滿手10張停機會格不超抽');
  var g2 = setup();
  forceEvent(g2, 0, chanceIdx, 'chance', 'go101');
  ok(g2.tiles[g2.players[0].pos].name === '信義101', '機會：前進到101格');
  var g3 = setup();
  g3.players.forEach(function (p) { p.cash = 5000; }); g3.bankFlow = cashSum(g3) - 60000;
  forceEvent(g3, 0, chanceIdx, 'chance', 'birthday');
  ok(g3.players[0].cash === 5900 && g3.players[1].cash === 4700 && conserved(g3), '機會：生日每人送300');
  var fateIdx = tileIdx(g, function (t) { return t.type === 'fate'; });
  var g4 = setup();
  forceEvent(g4, 0, fateIdx, 'fate', 'police');
  ok(g4.players[0].jail === 2 && g4.tiles[g4.players[0].pos].type === 'police', '命運：警察攔查進監獄（移到警察局格）');
  var g5 = setup();
  var posBefore = (fateIdx - 2 + g5.tiles.length) % g5.tiles.length;
  forceEvent(g5, 0, fateIdx, 'fate', 'back3');
  ok(g5.players[0].pos === (fateIdx - 3 + g5.tiles.length) % g5.tiles.length, '命運：後退3格觸發落點');
  var g6 = setup();
  g6.players[0].cash = 10000; g6.bankFlow = cashSum(g6) - 60000;
  forceEvent(g6, 0, fateIdx, 'fate', 'taxEvasion');
  ok(g6.players[0].cash === 8500, '補稅併入命運罰款 $1,500（無稅務格）');
  var g7 = setup(), bankIdx = tileIdx(g7, function (t) { return t.type === 'bank'; });
  var c7 = g7.players[0].cash; moveTo(g7, 0, bankIdx);
  ok(g7.players[0].cash === c7 && g7.pending && g7.pending.kind === 'bankLoan', '停銀行不自動領錢、跳貸款選擇');
  var formerCardIdx = 4; // 2人圖原卡片格位置，現為土地
  ok(g7.tiles[formerCardIdx].type === 'land', '原卡片格位置改土地可買可蓋房');
  moveTo(g7, 0, formerCardIdx);
  ok(g7.pending && g7.pending.kind === 'buy' && g7.pending.tile === formerCardIdx, '停原卡片格進買地選擇');
  [10, 14].forEach(function (idx) { // 2人圖原稅務(10)/車禍(14)位置
    var gg = setup();
    ok(gg.tiles[idx].type === 'land', '原' + (idx === 10 ? '稅務' : '車禍') + '格位置改土地');
    moveTo(gg, 0, idx);
    ok(gg.pending && gg.pending.kind === 'buy' && gg.pending.tile === idx, '停原' + (idx === 10 ? '稅務' : '車禍') + '格進買地選擇');
  });
})();

/* ---------- 賣資產籌錢/破產/結算 ---------- */
(function () {
  var g = setup(), li = landIdx(g, 4), own = landIdx(g, 3); // 避開移動經過銀行暫停
  g.tiles[li].owner = 1; g.tiles[li].level = 1; g.tiles[li].buildCosts = [600];
  g.tiles[own].owner = 0;
  g.players[0].cash = 10; g.bankFlow = cashSum(g) - 60000;
  var rent = E.rentOf(g, li, 0);
  moveTo(g, 0, li);
  ok(!g.players[0].bankrupt && g.players[0].cash >= 0, '現金不足自動賣地籌錢付租、不破產');
  ok(g.tiles[own].owner === -1, '賣掉的地歸銀行變空地');
  ok(conserved(g), '賣地付租後錢守恆');
  // 破產
  var g2 = setup(), li2 = tileIdx(g2, function (t) { return t.name === '信義101'; });
  g2.tiles[li2].owner = 1; g2.tiles[li2].level = 3; g2.tiles[li2].buildCosts = [1400, 1400, 1400];
  var own2 = landIdx(g2, 0); g2.tiles[own2].owner = 0;
  g2.players[0].cash = 100; g2.players[0].cards = ['free', 'trap']; // free 會免租，拿掉
  g2.players[0].cards = ['trap'];
  g2.bankFlow = cashSum(g2) - 60000;
  moveTo(g2, 0, li2);
  ok(g2.players[0].bankrupt && g2.players[0].cash === 0 && g2.players[0].cards.length === 0, '付不出租破產淘汰');
  ok(g2.tiles[own2].owner === -1 && g2.tiles[own2].level === 0, '破產資產歸銀行變空地');
  ok(g2.turn !== 0 && g2.phase === 'roll', '破產後自動換下一位不卡死');
  ok(conserved(g2), '破產後錢守恆');
  // 只剩一人提前結束
  var g3 = setup();
  g3.players[1].bankrupt = true; g3.players[2].bankrupt = true; g3.players[3].bankrupt = true;
  g3.turn = 0; g3.phase = 'act';
  E.apply(g3, 0, { type: 'end' });
  ok(g3.phase === 'over' && g3.winner === 0, '只剩一人未破產提前結束');
  // 回合數到結算排名：現金＋資產
  var g4 = setup();
  g4.round = 15; g4.order = [0, 1, 2, 3]; g4.turnIdx = 3; g4.turn = 3; g4.phase = 'act';
  var li4 = landIdx(g4, 7); g4.tiles[li4].owner = 1; g4.tiles[li4].level = 1; g4.tiles[li4].buildCosts = [700];
  g4.players[0].cash = 5000; g4.players[1].cash = 5000;
  E.apply(g4, 3, { type: 'end' });
  ok(g4.phase === 'over' && g4.standings.length === 4, '回合數到結算');
  var row1 = g4.standings.filter(function (r) { return r.seat === 1; })[0];
  ok(row1.assets === E.deedPriceOf(g4, g4.tiles[li4]).total && row1.total === 5000 + row1.assets, '結算資產=目前地價+建築價值（同購地總價）');
  ok(g4.standings[0].total >= g4.standings[1].total && g4.winner === g4.standings[0].seat, '排名依總資產、winner 第一名');
  // 回合數手動輸入：預設依人數、手動值夾 5–300、0＝不限
  ok(E.defaultRounds(2) === 30 && E.defaultRounds(3) === 60 && E.defaultRounds(4) === 90, '回合預設 2人30/3人60/4人90');
  ok(E.normRounds(undefined, 2) === 30 && E.normRounds('', 3) === 60 && E.normRounds('abc', 4) === 90, '回合空值/壞值回人數預設');
  ok(E.normRounds(45, 2) === 45 && E.normRounds(1, 2) === 5 && E.normRounds(999, 2) === 300 && E.normRounds(0, 2) === 0, '回合手動值夾 5–300、0＝不限');
  var gr2 = E.newGame({ players: [{ name: '甲', ai: 0 }, { name: '乙', ai: 2 }], seed: 5 });
  ok(gr2.rounds === 30, '2 人沒給回合數預設 30');
  var gr4 = E.newGame({ players: [{ name: '甲', ai: 0 }, { name: '乙', ai: 2 }, { name: '丙', ai: 2 }, { name: '丁', ai: 2 }], seed: 5 });
  ok(gr4.rounds === 90, '4 人沒給回合數預設 90');
  var grC = E.newGame({ players: [{ name: '甲', ai: 0 }, { name: '乙', ai: 2 }], rounds: 45, seed: 5 });
  ok(grC.rounds === 45, '手動輸入 45 回合照用');
  // 不限回合：超過舊上限不結算，只剩一人未破產才結算
  var gu = E.newGame({ players: [{ name: '甲', ai: 0 }, { name: '乙', ai: 2 }], rounds: 0, seed: 5 });
  ok(gu.rounds === 0, '不限回合 rounds=0');
  gu.round = 500; gu.order = [0, 1]; gu.turnIdx = 1; gu.turn = 1; gu.phase = 'act';
  E.apply(gu, 1, { type: 'end' });
  ok(gu.phase !== 'over' && gu.round === 501, '不限回合第 500 回合結束不結算');
  gu.players[1].bankrupt = true; gu.turn = 0; gu.phase = 'act';
  E.apply(gu, 0, { type: 'end' });
  ok(gu.phase === 'over' && gu.winner === 0, '不限回合只剩一人未破產結算');
  var recU = E.record(gu, null, 123);
  ok(recU && recU.rounds === 0 && recU.unlimited === 1, '排行榜記錄不限回合標記');
  ok(E.normRecord(recU).rounds === 0 && E.normRecord(recU).unlimited === 1, 'normRecord 保留不限標記');
  var rec45 = E.normRecord({ ts: 1, rounds: 45, ps: [{ n: '甲', a: '', w: 1, rank: 1, total: 1, cash: 1 }] });
  ok(rec45.rounds === 45 && rec45.unlimited === 0, 'normRecord 手動回合數照留');
})();

/* ---------- view 卡片公開 ---------- */
(function () {
  var g = E.newGame({ players: [{ name: '甲', ai: 0 }, { name: '乙', ai: 0 }], seed: 9 });
  g.players[1].cards = ['trap', 'steal'];
  var v = E.view(g, 0);
  ok(Array.isArray(v.players[0].cards), 'view 看得到自己手牌');
  ok(JSON.stringify(v.players[1].cards) === JSON.stringify(['trap','steal']) && v.players[1].cardCount === 2, 'view 別人卡片公開看得到');
  ok(!('seed' in v), 'view 不給 seed');
  var vs = E.view(g, -1);
  ok(vs.players.every(function (p) { return Array.isArray(p.cards); }), '觀戰 view 全員卡片公開');
  ok(v.godsOnMap.length === 2 && Array.isArray(v.roadblocks) && Array.isArray(v.log), 'view 含神明位置/路障/log');
  v.players[0].cash = 999999;
  ok(g.players[0].cash !== 999999, 'view 是深拷貝');
  var logText = JSON.stringify(E.view(g, 0).log);
  ok(logText.indexOf('"trap"') < 0, 'log 不因抽卡洩漏卡種（卡片公開走 view）');
})();

/* ---------- 排行榜 ---------- */
(function () {
  function finishedGame(players) {
    var g = E.newGame({ players: players, rounds: 15, seed: 5 });
    g.players.forEach(function (p, i) { if (i > 0) p.bankrupt = true; });
    g.turn = 0; g.phase = 'act'; g.pending = null;
    E.apply(g, 0, { type: 'end' });
    return g;
  }
  var gHuman = finishedGame([{ name: '甲', ai: 0 }, { name: '乙', ai: 0 }]);
  var rec = E.record(gHuman, null, 1000);
  ok(rec && rec.type === 'human' && rec.ps.length === 2, 'record：2真人 type=human、電腦不上榜');
  var gSolo = finishedGame([{ name: '甲', ai: 0 }, { name: '張飛', ai: 2 }]);
  var rec2 = E.record(gSolo, null, 2000);
  ok(rec2 && rec2.type === 'solo' && rec2.ps.length === 1, 'record：1真人 type=solo');
  ok(E.record(setup(), null, 1) === null, '未結束 record 回 null');
  var norm = E.normRecord(rec);
  ok(norm && norm.type === 'human' && norm.ps[0].rank >= 1, 'normRecord 合法紀錄');
  ok(E.normRecord({ ts: 0, ps: [] }) === null && E.normRecord(null) === null, 'normRecord 擋壞資料');
  var rows = E.standings([rec, rec2, { bad: 1 }]);
  ok(rows.length >= 1 && rows[0].name === '甲' && rows[0].wins === 2 && rows[0].games === 2, 'standings 聚合勝場/局數');
  ok(E.standings([rec, rec2], 'solo').every(function (r) { return r.games === 1; }), 'standings 可依 type 篩選');
})();

/* ---------- 銀行：貸款/還款/經過存領/利息/結算/電腦 ---------- */
(function () {
  var bankIdxOf = function (g) { return tileIdx(g, function (t) { return t.type === 'bank'; }); };
  // 貸款與還款
  var g = setup(), bi = bankIdxOf(g);
  moveTo(g, 0, bi);
  var c0 = g.players[0].cash;
  var r = E.apply(g, 0, { type: 'bankLoan' });
  ok(r.ok && g.players[0].cash === c0 + 3000 && g.players[0].loan === 3300 && !g.pending, '停銀行貸款 +$3,000、欠 $3,300');
  ok(conserved(g), '貸款後錢守恆');
  ok(!E.apply(g, 0, { type: 'bankLoan' }).ok, '同時最多一筆貸款（無 pending 不可再貸）');
  var c1 = g.players[0].cash; g.turn = 0; g.turnIdx = 0; g.phase = 'roll'; // 貸款後自動換人，輪回自己再還
  r = E.apply(g, 0, { type: 'bankRepay' }); // 自己回合提前還款
  ok(r.ok && g.players[0].cash === c1 - 3300 && g.players[0].loan === 0, '提前還款扣 $3,300');
  ok(conserved(g), '還款後錢守恆');
  // 欠款停銀行進還款選擇；現金不夠不可還
  var g2 = setup(); g2.players[0].loan = 3300; g2.players[0].cash = 1000; g2.bankFlow = cashSum(g2) - 60000;
  moveTo(g2, 0, bankIdxOf(g2));
  ok(g2.pending && g2.pending.kind === 'bankRepay', '有貸款停銀行進還款選擇');
  ok(!E.apply(g2, 0, { type: 'bankRepay' }).ok, '現金不夠不可還款');
  ok(E.apply(g2, 0, { type: 'decline' }).ok && !g2.pending, '先不還可離開選擇');
  // 經過銀行真人暫停：存款後繼續走完
  var g3 = setup(), bi3 = bankIdxOf(g3), n3 = g3.tiles.length;
  g3.turn = 0; g3.phase = 'roll'; g3.players[0].pos = (bi3 - 2 + n3) % n3; give(g3, 0, 'dice');
  r = E.apply(g3, 0, { type: 'card', card: 'dice', steps: 5 });
  ok(r.ok && g3.pending && g3.pending.kind === 'bankPass' && g3.pending.remaining === 3 && g3.players[0].pos === bi3,
    '真人經過銀行暫停（剩 3 步、停在銀行格）');
  ok(r.events.some(function (e) { return e.type === 'move' && e.partial && e.path.length === 2; }), '暫停前 move path 只到銀行');
  ok(!E.apply(g3, 0, { type: 'end' }).ok, '銀行選擇未完成不可結束回合');
  var c3 = g3.players[0].cash;
  r = E.apply(g3, 0, { type: 'bankPass', op: 'deposit', amount: 1000 });
  ok(r.ok && g3.players[0].deposit === 1000 && g3.players[0].cash <= c3 - 1000, '經過銀行存款 $1,000（落點土地待買）');
  ok(g3.players[0].pos === (bi3 + 3) % n3, '存完繼續走完剩餘 3 步');
  ok(conserved(g3), '存款後錢守恆');
  // 經過銀行領全部
  var g4 = setup(), bi4 = bankIdxOf(g4), n4 = g4.tiles.length;
  g4.players[0].deposit = 2500; g4.players[0].cash = 1000; g4.bankFlow = cashSum(g4) + 2500 - 60000;
  g4.turn = 0; g4.phase = 'roll'; g4.players[0].pos = (bi4 - 1 + n4) % n4; give(g4, 0, 'dice');
  E.apply(g4, 0, { type: 'card', card: 'dice', steps: 2 });
  r = E.apply(g4, 0, { type: 'bankPass', op: 'withdraw', amount: 'all' });
  ok(r.ok && g4.players[0].deposit === 0 && g4.players[0].cash === 3500, '經過銀行領全部存款');
  // 不動作
  var g5 = setup(), bi5 = bankIdxOf(g5), n5 = g5.tiles.length;
  g5.turn = 0; g5.phase = 'roll'; g5.players[0].pos = (bi5 - 1 + n5) % n5; give(g5, 0, 'dice');
  E.apply(g5, 0, { type: 'card', card: 'dice', steps: 4 });
  r = E.apply(g5, 0, { type: 'decline' });
  ok(r.ok && g5.players[0].pos === (bi5 + 3) % n5, '經過銀行不動作照樣走完');
  // 電腦經過銀行自動存/領、不暫停
  var g6 = setup(), bi6 = bankIdxOf(g6), n6 = g6.tiles.length;
  g6.players[2].cash = 8000; g6.bankFlow = cashSum(g6) - 60000;
  g6.turn = 2; g6.turnIdx = 2; g6.phase = 'roll'; g6.players[2].pos = (bi6 - 1 + n6) % n6; give(g6, 2, 'dice');
  r = E.apply(g6, 2, { type: 'card', card: 'dice', steps: 3 });
  ok(r.ok && g6.players[2].deposit === 1000 && g6.players[2].pos === (bi6 + 2) % n6, '電腦現金多經過銀行自動存 $1,000 不暫停');
  var g6b = setup(), bi6b = bankIdxOf(g6b), n6b = g6b.tiles.length;
  g6b.players[2].cash = 1000; g6b.players[2].deposit = 2000; g6b.bankFlow = cashSum(g6b) + 2000 - 60000;
  g6b.turn = 2; g6b.turnIdx = 2; g6b.phase = 'roll'; g6b.players[2].pos = (bi6b - 1 + n6b) % n6b; give(g6b, 2, 'dice');
  E.apply(g6b, 2, { type: 'card', card: 'dice', steps: 2 });
  ok(g6b.players[2].cash === 2000 && g6b.players[2].deposit === 1000, '電腦現金少經過銀行自動領 $1,000');
  // 電腦停銀行：現金低才貸
  var g7 = setup(); g7.players[2].cash = 1000;
  moveTo(g7, 2, bankIdxOf(g7));
  ok(E.think(g7, 2, 2).type === 'bankLoan', '電腦現金低停銀行選擇貸款');
  var g7b = setup(); moveTo(g7b, 2, bankIdxOf(g7b));
  ok(E.think(g7b, 2, 2).type === 'decline', '電腦現金夠停銀行不貸款');
  // 存款利息：過起點 +10%
  var g8 = setup(), n8 = g8.tiles.length;
  g8.players[0].deposit = 2000; g8.bankFlow = cashSum(g8) + 2000 - 60000;
  g8.turn = 0; g8.phase = 'roll'; g8.players[0].pos = n8 - 1; give(g8, 0, 'dice');
  r = E.apply(g8, 0, { type: 'card', card: 'dice', steps: 2 });
  ok(g8.players[0].deposit === 2200 && r.events.some(function (e) { return e.type === 'bankInterest' && e.amount === 200; }),
    '存款過起點 +10% 利息');
  ok(conserved(g8), '利息後錢守恆');
  // 結算：存款計入、貸款扣回
  var g9 = setup();
  g9.players[0].cash = 5000; g9.players[0].deposit = 4000; g9.players[0].loan = 3300;
  g9.players[1].cash = 6000;
  ok(E.totalOf(g9, 0) === 5700, '總資產 = 現金＋地產＋存款－貸款');
  g9.phase = 'over'; g9.standings = null;
  var rec9 = E.record(g9, null, 1);
  ok(rec9 !== null, '銀行結算 record 可產生');
  // view 公開銀行金額（不遮蔽）
  var v9 = E.view(g9, 1);
  ok(v9.players[0].deposit === 4000 && v9.players[0].loan === 3300, 'view 公開存款貸款金額');
  // 付不起先自動領存款
  var g10 = setup(), li10 = landIdx(g10, 4); // 避開移動經過銀行暫停
  g10.tiles[li10].owner = 1; g10.tiles[li10].level = 3;
  g10.players[0].cash = 100; g10.players[0].deposit = 5000; g10.bankFlow = cashSum(g10) + 5000 - 60000;
  var rent10 = E.rentOf(g10, li10, 0);
  r = moveTo(g10, 0, li10);
  ok(!g10.players[0].bankrupt && g10.players[0].deposit < 5000 && r.events.some(function (e) { return e.type === 'bankWithdraw' && e.auto; }),
    '付過路費現金不夠先自動領存款（租金 ' + rent10 + '）');
})();

/* ---------- think/auto 合法＋完整模擬 ---------- */
function playGame(playerCount, rounds, level, seed, useAuto) {
  var players = [];
  for (var i = 0; i < playerCount; i++) players.push({ name: 'P' + i, ai: level });
  var g = E.newGame({ players: players, rounds: rounds, seed: seed, aiLevel: level });
  var steps = 0;
  while (g.phase !== 'over') {
    if (++steps > 20000) return { err: '步數爆掉（卡死）' };
    var seat = g.turn;
    var before = [g.seed, g.ply, g.phase, g.turn, g.log.length, cashSum(g)].join('|');
    var act = useAuto ? E.auto(g, seat) : E.think(g, seat, level);
    if (!useAuto && [g.seed, g.ply, g.phase, g.turn, g.log.length, cashSum(g)].join('|') !== before) return { err: 'think 改了狀態' };
    var r = E.apply(g, seat, act);
    if (!r.ok) return { err: '行動不合法 ' + JSON.stringify(act) + ' -> ' + r.error + ' phase=' + g.phase + ' pending=' + JSON.stringify(g.pending) };
    if (g.players.some(function (p) { return p.cash < 0 || p.cash % 1 !== 0; })) return { err: '現金負數/非整數' };
    if (!conserved(g)) return { err: '錢不守恆 sum=' + cashSum(g) + ' bankFlow=' + g.bankFlow };
    if (g.players.some(function (p) { return p.cards.length > 10; })) return { err: '手牌超過10' };
    if (g.godsOnMap.length > 2) return { err: '地圖神明超過2位' };
  }
  if (!g.standings || g.winner !== g.standings[0].seat) return { err: '結算 winner 不對' };
  return { g: g, steps: steps };
}
(function () {
  var t0 = Date.now(), errs = [], games = 0, totalSteps = 0;
  [2, 3, 4].forEach(function (pc) {
    [15, 30].forEach(function (rounds) {
      [1, 2, 3].forEach(function (level) {
        for (var i = 0; i < 6; i++) {
          var r = playGame(pc, rounds, level, 100000 + pc * 10000 + rounds * 100 + level * 10 + i, false);
          games++;
          if (r.err) errs.push(pc + '人/' + rounds + '回合/難度' + level + ' 第' + i + '局：' + r.err);
          else totalSteps += r.steps;
        }
      });
    });
  });
  ok(errs.length === 0, games + ' 局電腦互打（2/3/4人×15/30回合×三難度）跑完不卡死、每步合法、錢守恆、無負現金' + (errs.length ? '：' + errs.slice(0, 3).join('；') : ''));
  console.log('  ' + games + ' 局共 ' + totalSteps + ' 步，耗時 ' + (Date.now() - t0) + 'ms');
  var errs2 = [];
  for (var i = 0; i < 12; i++) {
    var r2 = playGame(2 + (i % 3), i % 2 ? 30 : 15, 2, 777000 + i * 131, true);
    if (r2.err) errs2.push('auto 第' + i + '局：' + r2.err);
  }
  ok(errs2.length === 0, '12 局全 auto 代打跑完不卡死' + (errs2.length ? '：' + errs2.join('；') : ''));
  // 序列化 round-trip 續玩
  var g = E.newGame({ players: [{ name: '甲', ai: 2 }, { name: '乙', ai: 2 }], rounds: 15, seed: 4242 });
  for (var s = 0; s < 30 && g.phase !== 'over'; s++) E.apply(g, g.turn, E.think(g, g.turn, 2));
  var restored = clone(g);
  eq(restored, g, 'JSON round-trip 完全相同');
  var guard = 0;
  while (restored.phase !== 'over' && guard++ < 5000) {
    var rr = E.apply(restored, restored.turn, E.auto(restored, restored.turn));
    if (!rr.ok) break;
  }
  ok(restored.phase === 'over', '還原狀態可續玩到結束');
})();

/* ---------- 卡片全面稽核（2027-01-02 三 bug＋13 張逐張） ---------- */
(function () {
  // 1) 遙控骰子步數跟骰子顆數：1顆1-6、2顆2-12（真人/電腦/邀請 Muse 同一引擎驗證）
  var g = setup(); g.diceCount = 1; give(g, 0, 'dice');
  var r = E.apply(g, 0, { type: 'card', card: 'dice', steps: 7 });
  ok(!r.ok && r.error === 'badSteps' && g.players[0].cards.indexOf('dice') >= 0, '稽核遙控：1顆骰走7步被拒、卡不扣');
  r = E.apply(g, 0, { type: 'card', card: 'dice', steps: 1 });
  ok(r.ok && g.players[0].pos === 1, '稽核遙控：1顆骰可走1步');
  g = setup(); g.diceCount = 1; g.players[0].ai = 3; give(g, 0, 'dice');
  var aiSteps = [];
  for (var seedTry = 0; seedTry < 40; seedTry++) { var gg = clone(g); gg.seed = seedTry; var act = E.think(gg, 0, 3); if (act.card === 'dice') aiSteps.push(act.steps); }
  ok(aiSteps.every(function (n) { return n >= 1 && n <= 6; }), '稽核遙控：電腦1顆骰選步不超過6（樣本' + aiSteps.length + '次）');
  g = setup(); g.diceCount = 2; give(g, 0, 'dice');
  ok(!E.apply(g, 0, { type: 'card', card: 'dice', steps: 1 }).ok, '稽核遙控：2顆骰走1步被拒');
  ok(E.apply(g, 0, { type: 'card', card: 'dice', steps: 12 }).ok, '稽核遙控：2顆骰可走12步');
  eq(E.diceStepsRange({ diceCount: 1, playerCount: 2 }), { min: 1, max: 6 }, '稽核遙控：diceStepsRange 1顆');
  eq(E.diceStepsRange({ diceCount: 2, playerCount: 4 }), { min: 2, max: 12 }, '稽核遙控：diceStepsRange 2顆');
  // 烏龜生效中不能浪費遙控骰子
  g = setup(); g.players[0].turtle = 3; give(g, 0, 'dice');
  ok(!E.apply(g, 0, { type: 'card', card: 'dice', steps: 3 }).ok, '稽核遙控：烏龜生效中不可用');

  // 2) 購地卡：有房地可買（地價＋建築價值）、空地可買、現金不足拒絕
  g = setup(); var li = landIdx(g, 0); g.tiles[li].owner = 1; g.tiles[li].level = 1; g.tiles[li].buildCosts = [0]; g.phase = 'roll'; g.players[0].pos = li; give(g, 0, 'deed');
  var dq = E.deedPriceOf(g, g.tiles[li]), cashBefore = g.players[0].cash, ownerBefore = g.players[1].cash;
  r = E.apply(g, 0, { type: 'card', card: 'deed', tile: li });
  ok(r.ok && g.tiles[li].owner === 0 && g.tiles[li].level === 1, '購地：有房子的地可強買、房子保留');
  ok(dq.total === dq.land + dq.building && dq.building === E.buildCostOf(g.tiles[li], g), '購地：總價＝地價＋建築價值（每級蓋房費）');
  ok(g.players[0].cash === cashBefore - dq.total && g.players[1].cash === ownerBefore + dq.total, '購地：總價付給原地主');
  ok(r.events.some(function (e) { return e.type === 'deed' && e.price === dq.total && e.landPrice === dq.land && e.buildingPrice === dq.building && e.level === 1; }), '購地：事件帶總價明細');
  ok(E.assetsOf(g, 0) === dq.total, '購地：買下後資產＝付出的總價（免費蓋的房也照目前價值）');
  g = setup(); li = landIdx(g, 0); g.tiles[li].owner = 1; g.tiles[li].level = 0; g.players[0].cash = 10; g.phase = 'roll'; g.players[0].pos = li; give(g, 0, 'deed');
  ok(!E.apply(g, 0, { type: 'card', card: 'deed', tile: li }).ok && g.players[0].cards.indexOf('deed') >= 0, '購地：現金不足拒絕且不扣卡');
  // 物價指數後：地價與建築價值都乘指數
  g = setup(); g.round = 11; li = landIdx(g, 9); g.tiles[li].owner = 1; g.tiles[li].level = 4; g.tiles[li].buildCosts = [500, 500, 500, 500];
  dq = E.deedPriceOf(g, g.tiles[li]);
  ok(dq.land === E.priceOf(g, g.tiles[li]) && dq.building === 4 * E.buildCostOf(g.tiles[li], g) && dq.total > g.tiles[li].price, '購地：物價121時地價建築都漲');
  g.phase = 'roll'; g.players[0].pos = li; give(g, 0, 'deed'); g.players[0].cash = dq.total;
  ok(E.apply(g, 0, { type: 'card', card: 'deed', tile: li }).ok && g.tiles[li].level === 4, '購地：旅館4級可強買');
  // 查封中、原地主在監獄：照舊可買，查封保留
  g = setup(); li = landIdx(g, 2); g.tiles[li].owner = 1; g.tiles[li].level = 2; g.tiles[li].sealed = 2; g.players[1].jail = 2; g.phase = 'roll'; g.players[0].pos = li; give(g, 0, 'deed');
  ok(E.apply(g, 0, { type: 'card', card: 'deed', tile: li }).ok && g.tiles[li].owner === 0 && g.tiles[li].sealed === 2 && g.tiles[li].level === 2, '購地：查封地/原地主在監獄可買、查封保留');
  // 電腦：集滿區最後一塊（含房子）會強買；現金不夠留預備金不買
  g = setup(); var landsD = g.tiles.map(function (t, i) { return { t: t, i: i }; }).filter(function (x) { return x.t.type === 'land'; });
  var d0 = landsD[0].t.district, sameD = landsD.filter(function (x) { return x.t.district === d0; });
  sameD.forEach(function (x, k) { x.t.owner = k === sameD.length - 1 ? 1 : 0; });
  var lastD = sameD[sameD.length - 1]; lastD.t.level = 3; lastD.t.buildCosts = [500, 500, 500];
  g.phase = 'roll'; g.players[0].pos = lastD.i; give(g, 0, 'deed');
  var aiAct = E.think(g, 0, 2);
  ok(aiAct.card === 'deed' && aiAct.tile === lastD.i, '購地：電腦強買集滿區最後一塊（含房子）');
  g.players[0].cash = E.deedPriceOf(g, lastD.t).total + 100; // 付得起但留不住預備金
  ok(E.think(g, 0, 2).card !== 'deed', '購地：電腦現金太緊不強買');

  // 3) 烏龜可對自己用，下回合走1步；重複中烏龜拒絕
  g = setup(); give(g, 0, 'turtle');
  r = E.apply(g, 0, { type: 'card', card: 'turtle', target: 0 });
  ok(r.ok && g.players[0].turtle === 3, '稽核烏龜：可對自己用、剩3回合');
  give(g, 0, 'turtle');
  ok(!E.apply(g, 0, { type: 'card', card: 'turtle', target: 0 }).ok, '稽核烏龜：已中烏龜不可重複用');
  E.apply(g, 0, { type: 'roll' });
  ok(g.players[0].pos === 1 && g.players[0].turtle === 2, '稽核烏龜：自己第一回合走1步、還剩2回合');

  // 其餘逐張：路障/停留/拆屋/查封/免費/均富/搶奪/免罪/請神送神/陷害
  g = setup(); g.phase = 'roll'; give(g, 0, 'roadblock');
  ok(E.apply(g, 0, { type: 'card', card: 'roadblock', tile: 5 }).ok && g.roadblocks.length === 1, '稽核路障：放格成功');
  give(g, 0, 'roadblock');
  ok(!E.apply(g, 0, { type: 'card', card: 'roadblock', tile: 5 }).ok, '稽核路障：同格不可重複放');
  ok(!E.apply(g, 0, { type: 'card', card: 'roadblock', tile: 0 }).ok, '稽核路障：起點不可放');

  g = setup(); var li2 = landIdx(g, 1); g.players[0].pos = li2; g.phase = 'act'; give(g, 0, 'stay');
  ok(!E.apply(g, 0, { type: 'card', card: 'stay' }).ok, '稽核停留：移動後不可用');
  g.phase = 'roll';
  r = E.apply(g, 0, { type: 'card', card: 'stay' });
  ok(r.ok && !g.pending && g.players[0].pos === li2 && g.turn === 1, '稽核停留：行動前用、原地停一回合結束、不觸發買地');

  g = setup(); li = landIdx(g, 0); g.tiles[li].owner = 1; g.tiles[li].level = 2; g.tiles[li].buildCosts = [500, 500];
  g.phase = 'roll'; give(g, 0, 'demolish');
  ok(E.apply(g, 0, { type: 'card', card: 'demolish', tile: li }).ok && g.tiles[li].level === 1, '稽核拆屋：拆一級');
  give(g, 0, 'seal');
  ok(E.apply(g, 0, { type: 'card', card: 'seal', tile: li }).ok && g.tiles[li].sealed === 3, '稽核查封：封3回合');
  give(g, 0, 'seal');
  ok(!E.apply(g, 0, { type: 'card', card: 'seal', tile: li }).ok, '稽核查封：已查封不可重複');

  g = setup(); li = landIdx(g, 3); g.tiles[li].owner = 1; g.tiles[li].level = 1;
  g.players[0].pos = (li - 2 + g.tiles.length) % g.tiles.length; give(g, 0, 'free'); give(g, 0, 'dice');
  var cashBefore = g.players[0].cash;
  E.apply(g, 0, { type: 'card', card: 'dice', steps: 2 });
  ok(g.pending && g.pending.kind === 'freeCard' && g.players[0].cash === cashBefore, '稽核免費：跳出問、還沒扣錢');
  ok(E.apply(g, 0, { type: 'freeCard' }).ok && g.players[0].cash === cashBefore && g.players[0].cards.indexOf('free') < 0, '稽核免費：用了免付消耗');
  g = setup(); give(g, 0, 'free');
  ok(!E.apply(g, 0, { type: 'card', card: 'free' }).ok, '稽核免費：不可手動用');

  g = setup(); g.players[0].cash = 1000; g.players[1].cash = 3000; g.players[2].cash = 2000; g.players[3].cash = 2000;
  g.phase = 'roll'; give(g, 0, 'equalize');
  E.apply(g, 0, { type: 'card', card: 'equalize' });
  ok(g.players.every(function (p) { return p.cash === 2000; }), '稽核均富：現金平均');

  g = setup(); g.phase = 'roll'; g.players[1].cards = ['trap']; give(g, 0, 'steal');
  ok(E.apply(g, 0, { type: 'card', card: 'steal', target: 1 }).ok && g.players[0].cards.indexOf('trap') >= 0, '稽核搶奪：搶到卡');
  g = setup(); g.phase = 'roll'; g.players[0].cards = ['steal'].concat(Array(9).fill('trap')); g.players[1].cards = ['trap'];
  ok(!E.apply(g, 0, { type: 'card', card: 'steal', target: 1 }).ok, '稽核搶奪：手牌滿不可搶（不超上限）');
  g = setup(); g.phase = 'roll'; give(g, 0, 'steal');
  ok(!E.apply(g, 0, { type: 'card', card: 'steal', target: 1 }).ok, '稽核搶奪：對方沒卡拒絕');

  g = setup(); g.players[0].jail = 2; give(g, 0, 'pardon');
  ok(E.apply(g, 0, { type: 'card', card: 'pardon' }).ok && g.players[0].jail === 0, '稽核免罪：出監獄');
  g = setup(); give(g, 0, 'pardon');
  ok(!E.apply(g, 0, { type: 'card', card: 'pardon' }).ok, '稽核免罪：沒被關不可用');

  g = setup(); g.phase = 'roll'; g.players[0].god = { type: 'poor', left: 3 }; give(g, 0, 'sendgod');
  ok(E.apply(g, 0, { type: 'card', card: 'sendgod', mode: 'send' }).ok && !g.players[0].god, '稽核請神送神：送走窮神');
  g = setup(); g.phase = 'roll'; E.GOOD_GODS.forEach(function (t) { g.godCooldown[t] = 0; }); give(g, 0, 'sendgod');
  r = E.apply(g, 0, { type: 'card', card: 'sendgod', mode: 'invite' });
  ok(r.ok && g.players[0].god && E.GOOD_GODS.indexOf(g.players[0].god.type) >= 0, '稽核請神送神：請到好神');

  g = setup(); g.phase = 'roll'; give(g, 0, 'trap');
  ok(E.apply(g, 0, { type: 'card', card: 'trap', target: 1 }).ok && g.players[1].jail === 2, '稽核陷害：進監獄');
  give(g, 0, 'trap');
  ok(!E.apply(g, 0, { type: 'card', card: 'trap', target: 1 }).ok, '稽核陷害：已在監獄不可重複陷害');
  ok(!E.apply(g, 0, { type: 'card', card: 'trap', target: 0 }).ok, '稽核陷害：不可對自己用');
})();


/* ---------- 物價起始倍數＋神明勾選 ---------- */
(function () {
  var P2=[{name:'甲',ai:0},{name:'乙',ai:0}];
  [1,2,3].forEach(function(m){
    var g=E.newGame({players:P2,seed:7,priceMult:m});
    ok(g.priceMult===m && E.priceIndexPct(g)===m*100,'物價起始 '+m+' 倍指數 '+(m*100));
    g.round=11; ok(E.priceIndexPct(g)===Math.round(m*110),'物價 '+m+' 倍第11回合漲一成');
    var t=g.tiles.filter(function(x){return x.type==='land'})[0]; g.round=1;
    ok(E.priceOf(g,t)===Math.round(t.price*m/10)*10,'物價 '+m+' 倍地價跟著倍');
  });
  ok(E.newGame({players:P2,seed:7,priceMult:9}).priceMult===1,'物價倍數壞值回1倍');
  var none=E.newGame({players:P2,seed:7,godsEnabled:[]});
  ok(none.godsEnabled.length===0 && none.godsOnMap.length===0,'神明全不選：地圖不生成');
  var only=E.newGame({players:P2,seed:7,godsEnabled:['wealth','wealth','bad']});
  eq(only.godsEnabled,['wealth'],'神明勾選去重去壞值');
  ok(only.godsOnMap.every(function(x){return x.type==='wealth'}),'神明只勾財神：只生成財神');
  eq(E.newGame({players:P2,seed:7}).godsEnabled,E.GODS,'神明省略=五位全開');
  // 請神送神卡請神尊重勾選：只開土地公
  var g=setup(); g.godsEnabled=['land']; g.phase='roll'; E.GODS.forEach(function(t){g.godCooldown[t]=0}); give(g,0,'sendgod');
  var r=E.apply(g,0,{type:'card',card:'sendgod',mode:'invite'});
  ok(r.ok && g.players[0].god.type==='land','請神送神卡只請勾選的好神');
  g=setup(); g.godsEnabled=[]; g.phase='roll'; give(g,0,'sendgod');
  ok(!E.apply(g,0,{type:'card',card:'sendgod',mode:'invite'}).ok && g.players[0].cards.indexOf('sendgod')>=0,'神明全不選：請神送神卡請不到神不扣卡');
  // 請神送神卡點了沒反應修復：逐情境選項與原因、指定請神
  g=setup(); g.phase='roll'; E.GODS.forEach(function(t){g.godCooldown[t]=0}); g.godsOnMap=[]; give(g,0,'sendgod');
  var sgo=E.sendgodOptions(g,0);
  ok(!sgo.canSend && sgo.invite.every(function(o){return o.ok}),'請神選項：沒神時三位好神都可請');
  r=E.apply(g,0,{type:'card',card:'sendgod',mode:'invite',god:'land'});
  ok(r.ok && g.players[0].god.type==='land','請神選項：指定請土地公就來土地公');
  g=setup(); g.phase='roll'; g.players[0].god={type:'wealth',left:3}; E.GODS.forEach(function(t){g.godCooldown[t]=0}); g.godsOnMap=[]; give(g,0,'sendgod');
  sgo=E.sendgodOptions(g,0);
  ok(!sgo.canSend && sgo.invite.filter(function(o){return o.type==='wealth'})[0].reason==='已經在你身上' && sgo.invite.filter(function(o){return o.type==='fortune'})[0].ok,'請神選項：好神在身講原因、別位可請換掉');
  r=E.apply(g,0,{type:'card',card:'sendgod',mode:'invite',god:'fortune'});
  ok(r.ok && g.players[0].god.type==='fortune' && g.godCooldown.wealth===3,'請神選項：請福神換掉財神、財神冷卻');
  g=setup(); g.phase='act'; g.players[0].god={type:'unlucky',left:2}; give(g,0,'sendgod');
  ok(E.sendgodOptions(g,0).canSend,'請神選項：衰神在身可送走');
  g=setup(); g.phase='act'; g.godsOnMap=[{type:'wealth',pos:3}]; g.players[1].god={type:'fortune',left:4}; E.GODS.forEach(function(t){g.godCooldown[t]=0}); g.godCooldown.land=2; give(g,0,'sendgod');
  sgo=E.sendgodOptions(g,0);
  ok(sgo.invite.every(function(o){return !o.ok}) && /地圖上/.test(sgo.invite[0].reason) && /附身/.test(sgo.invite[1].reason) && /冷卻/.test(sgo.invite[2].reason),'請神選項：全請不到逐位講原因（地圖/附身/冷卻）');
  ok(!E.apply(g,0,{type:'card',card:'sendgod',mode:'invite'}).ok && g.players[0].cards.indexOf('sendgod')>=0,'請神選項：全請不到引擎拒絕不扣卡');
  ok(!E.apply(g,0,{type:'card',card:'sendgod',mode:'invite',god:'wealth'}).ok && g.players[0].cards.indexOf('sendgod')>=0,'請神選項：指定請地圖上的財神拒絕不扣卡');
  g=setup(); g.phase='act'; g.godsEnabled=['poor']; give(g,0,'sendgod');
  ok(E.sendgodOptions(g,0).invite.every(function(o){return !o.ok && /沒勾選/.test(o.reason)}),'請神選項：好神全沒勾選講原因');
  // 機會福神/命運窮神沒勾不抽：多種子掃描不出現
  var seenBad=0;
  for(var seed=1;seed<=60;seed++){
    var gg=E.newGame({players:P2,seed:seed,godsEnabled:['wealth']});
    gg.order=[0,1];gg.turnIdx=0;gg.turn=0;gg.phase='roll';gg.godsOnMap=[];E.GODS.forEach(function(t){gg.godCooldown[t]=99});
    var chance=tileIdx(gg,function(t){return t.type==='chance'});
    gg.players[0].pos=(chance-2+gg.tiles.length)%gg.tiles.length; gg.players[0].cards=['dice'];
    var rr=E.apply(gg,0,{type:'card',card:'dice',steps:2});
    if(rr.events.some(function(e){return e.type==='chance'&&e.id==='fortuneGod'})) seenBad++;
    var gf=E.newGame({players:P2,seed:seed+1000,godsEnabled:['wealth']});
    gf.order=[0,1];gf.turnIdx=0;gf.turn=0;gf.phase='roll';gf.godsOnMap=[];E.GODS.forEach(function(t){gf.godCooldown[t]=99});
    var fate=tileIdx(gf,function(t){return t.type==='fate'});
    gf.players[0].pos=(fate-2+gf.tiles.length)%gf.tiles.length; gf.players[0].cards=['dice'];
    var rf=E.apply(gf,0,{type:'card',card:'dice',steps:2});
    if(rf.events.some(function(e){return e.type==='fate'&&e.id==='poorGod'})) seenBad++;
  }
  ok(seenBad===0,'沒勾福神/窮神：機會命運不抽附身事件');
  // 排行榜記錄倍數與神明
  var gr=E.newGame({players:P2,seed:3,priceMult:3,godsEnabled:['wealth','poor']});
  gr.phase='over'; gr.standings=E.view(gr,0).players.map(function(p,i){return{seat:i,name:p.name,avatar:p.avatar,cash:p.cash,assets:0,total:p.cash,rank:i+1,bankrupt:false}});
  gr.winner=0;
  var rec=E.record(gr,null,99);
  ok(rec.priceMult===3 && JSON.stringify(rec.godsEnabled)===JSON.stringify(['wealth','poor']),'排行榜記錄物價倍數與神明勾選');
  var nr=E.normRecord(rec);
  ok(nr.priceMult===3 && JSON.stringify(nr.godsEnabled)===JSON.stringify(['wealth','poor']),'normRecord 保留倍數與神明');
})();


/* ---------- 2人六項：代表色/卡片時機/自動結束/觸發卡 ---------- */
(function () {
  function g2(seed) {
    var g = E.newGame({ players: [{ name: '甲', ai: 0, color: 'pink' }, { name: '乙', ai: 2, color: 'pink' }], seed: seed || 11, godsEnabled: [] });
    g.order = [0, 1]; g.turnIdx = 0; g.turn = 0; g.phase = 'roll'; g.pending = null; g.godsOnMap = [];
    g.players.forEach(function (pl) { pl.cards = []; pl.cash = 15000; pl.pos = 0; });
    return g;
  }
  var g = g2();
  ok(g.players[0].color === 'pink' && g.players[1].color !== 'pink', '2人代表色：選粉紅保留、撞色自動錯開');
  ok(E.view(g, 0).players[0].color === 'pink', '2人代表色：view 帶顏色');
  var g34 = E.newGame({ players: [{name:'甲',color:'pink'},{name:'乙',color:'pink'},{name:'丙'}], seed: 3 });
  ok(g34.players[0].color === 'pink' && g34.players[1].color !== 'pink' && g34.players[2].color !== g34.players[0].color && g34.players[2].color !== g34.players[1].color, '3人代表色：選色保留、撞色錯開');
  // 行動前可用卡，移動後不可用且自動換人
  g = g2(); give(g, 0, 'turtle');
  ok(E.apply(g, 0, { type: 'card', card: 'turtle', target: 1 }).ok && g.turn === 0 && g.phase === 'roll', '2人卡片：行動前可用、用完仍可擲骰');
  g.players[0].cards = ['dice', 'trap'];
  var land = landIdx(g, 0); g.players[0].pos = (land - 2 + 16) % 16;
  var r = E.apply(g, 0, { type: 'card', card: 'dice', steps: 2 });
  ok(r.ok && g.pending && g.pending.kind === 'buy' && g.turn === 0, '2人移動後停空地：先選買不買');
  ok(!E.apply(g, 0, { type: 'card', card: 'trap', target: 1 }).ok, '2人卡片：移動後不可用（待選中也不行）');
  ok(E.apply(g, 0, { type: 'decline' }).ok && g.turn === 1 && g.phase === 'roll', '2人自動結束：選完不用按結束直接換人');
  // 無 pending 直接自動換人
  g = g2(); g.players[0].cards = ['dice']; var chance = tileIdx(g, function (t) { return t.type === 'chance'; });
  g.players[0].pos = (chance - 1 + 16) % 16;
  // 用 dice 走1到機會可能再擲，改走銀行格外無 pending 格：起點前一格走1回起點
  g.players[0].pos = 15; r = E.apply(g, 0, { type: 'card', card: 'dice', steps: 1 });
  ok(r.ok && g.turn === 1, '2人自動結束：移動結算完直接換人');
  // 免費卡觸發詢問：用與不用
  function rentSetup() {
    var gg = g2(); var li = landIdx(gg, 2);
    gg.tiles[li].owner = 1; gg.tiles[li].level = 2;
    gg.players[0].cards = ['dice', 'free']; gg.players[0].pos = (li - 2 + 16) % 16;
    E.apply(gg, 0, { type: 'card', card: 'dice', steps: 2 });
    return gg;
  }
  g = rentSetup();
  ok(g.pending && g.pending.kind === 'freeCard' && g.players[0].cash === 15000, '2人免費卡：移動後跳出問、還沒扣錢');
  ok(E.apply(g, 0, { type: 'freeCard' }).ok && g.players[0].cash === 15000 && g.players[0].cards.indexOf('free') < 0 && g.turn === 1, '2人免費卡：用了免付並自動換人');
  g = rentSetup(); var rentAmt = g.pending.rent;
  ok(E.apply(g, 0, { type: 'decline' }).ok && g.players[0].cash === 15000 - rentAmt && g.players[0].cards.indexOf('free') >= 0 && g.turn === 1, '2人免費卡：不用照付、卡保留');
  ok(E.think(rentSetup(), 0, 2).type === 'freeCard', '2人電腦：過路費高用免費卡');
  // 免罪卡觸發詢問：進監獄
  function jailSetup() {
    var gg = g2(); var pol = tileIdx(gg, function (t) { return t.type === 'police'; });
    gg.players[0].cards = ['dice', 'pardon']; gg.players[0].pos = (pol - 2 + 16) % 16;
    E.apply(gg, 0, { type: 'card', card: 'dice', steps: 2 });
    return gg;
  }
  g = jailSetup();
  ok(g.players[0].jail === 2 && g.pending && g.pending.kind === 'pardonUse', '2人免罪卡：剛進監獄跳出問');
  ok(E.apply(g, 0, { type: 'pardon' }).ok && g.players[0].jail === 0 && g.turn === 1, '2人免罪卡：用了出獄並自動換人');
  g = jailSetup();
  ok(E.apply(g, 0, { type: 'decline' }).ok && g.players[0].jail === 2 && g.turn === 1, '2人免罪卡：不用照關');
  // 停留卡行動前用：原地停一回合直接結束、不擲骰、不觸發腳下格
  g = g2(); var li2 = landIdx(g, 1); g.players[0].pos = li2; g.players[0].cards = ['stay'];
  r = E.apply(g, 0, { type: 'card', card: 'stay' });
  ok(r.ok && !g.pending && g.players[0].pos === li2 && g.turn === 1 && g.phase === 'roll', '2人停留卡：原地停一回合換人、不觸發買地');
  // 3人比照2人：移動後不可用卡、自動結束
  var g3 = E.newGame({ players: [{name:'甲'},{name:'乙'},{name:'丙'}], seed: 5, godsEnabled: [] });
  g3.order = [0,1,2]; g3.turnIdx = 0; g3.turn = 0; g3.phase = 'act'; g3.players[0].cards = ['turtle'];
  ok(!E.apply(g3, 0, { type: 'card', card: 'turtle', target: 1 }).ok, '3人比照2人：移動後不可用卡');
})();

/* ---------- 銀行開關：2人恆無、3/4人預設無、選有才開 ---------- */
(function () {
  var g = E.newGame({ players: [{name:'甲'},{name:'乙'}], seed: 3, godsEnabled: [] });
  g.order = [0,1]; g.turnIdx = 0; g.turn = 0; g.phase = 'roll';
  var t8 = g.tiles[8];
  ok(t8.type === 'land' && t8.price > 0 && t8.district >= 0, '2人無銀行：原銀行格8改土地 ' + t8.name + ' $' + t8.price + ' ' + t8.districtName);
  ok(!g.tiles.some(function (t) { return t.type === 'bank'; }), '2人無銀行：地圖沒有銀行格');
  ok(E.apply(g, 0, { type: 'bankLoan' }).error === 'noBank', '2人無銀行：貸款動作拒絕');
  ok(E.apply(g, 0, { type: 'bankPass', op: 'deposit', amount: 500 }).error === 'noBank', '2人無銀行：存款動作拒絕');
  g.players[0].loan = 3300; g.players[0].deposit = 1000; // 舊存檔殘留也不該能還/領利息
  ok(E.apply(g, 0, { type: 'bankRepay' }).error === 'noBank', '2人無銀行：還款動作拒絕');
  ok(E.view(g, 0).legal.indexOf('bankRepay') < 0, '2人無銀行：legal 不含 bankRepay');
  g.players[0].pos = 15; g.players[0].cards = ['dice'];
  var dep0 = g.players[0].deposit;
  E.apply(g, 0, { type: 'card', card: 'dice', steps: 2 }); // 過起點
  ok(g.players[0].deposit === dep0, '2人無銀行：過起點無存款利息');
  [3,4].forEach(function (n) {
    var gg = E.newGame({ players: Array.from({length:n},function(_,i){return {name:'P'+i};}), seed: 3, godsEnabled: [] });
    ok(!gg.bankEnabled && !gg.tiles.some(function (t) { return t.type === 'bank'; }), n + '人預設無銀行：銀行格變土地、土地 ' + (n===3?20:28) + ' 塊');
    var gb = E.newGame({ players: Array.from({length:n},function(_,i){return {name:'P'+i};}), seed: 3, godsEnabled: [], bankEnabled: true });
    ok(gb.bankEnabled && gb.tiles.filter(function(t){return t.type==='bank';}).length===1 && gb.tiles.filter(function(t){return t.type==='land';}).length===(n===3?18:26), n + '人選有銀行+商店：銀行一格、土地 ' + (n===3?18:26) + ' 塊');
    ok(E.apply(gg, gg.turn, { type: 'bankLoan' }).error === 'noBank', n + '人無銀行：貸款拒絕');
  });
  ok(E.normBankEnabled(true, 2) === false && E.normBankEnabled(true, 3) === true && E.normBankEnabled(undefined, 4) === false, '銀行開關正規化：2人恆無、3/4預設無');
})();

/* ---------- 開局隨機站位（全人數） ---------- */
(function () {
  var seen = {};
  for (var seed = 1; seed <= 30; seed++) {
    var g = E.newGame({ players: [{name:'甲'},{name:'乙'}], seed: seed, godsEnabled: [] });
    ok(g.players[0].pos !== g.players[1].pos, '開局站位不重複 seed' + seed);
    ok(JSON.stringify(g.startPositions) === JSON.stringify(g.players.map(function(p){return p.pos;})), 'startPositions 與 pos 一致');
    seen[g.players[0].pos] = 1;
    if (seed === 1) {
      var st = g.log.filter(function(e){return e.type==='start';})[0];
      ok(st && JSON.stringify(st.positions) === JSON.stringify(g.startPositions), 'start 事件帶 positions（全桌同步）');
      var g2 = E.newGame({ players: [{name:'甲'},{name:'乙'}], seed: seed, godsEnabled: [] });
      ok(JSON.stringify(g2.startPositions) === JSON.stringify(g.startPositions), '同種子同站位（可重現）');
    }
  }
  ok(Object.keys(seen).length >= 8, '開局站位夠隨機（30局出現' + Object.keys(seen).length + '種）');
  [3,4].forEach(function(n){
    var gg = E.newGame({ players: Array.from({length:n},function(_,i){return {name:'P'+i};}), seed: 9, godsEnabled: [] });
    ok(new Set(gg.players.map(function(p){return p.pos;})).size===n && JSON.stringify(gg.startPositions)===JSON.stringify(gg.players.map(function(p){return p.pos;})), n + '人比照2人：開局隨機站位不重複');
  });
})();

/* ---------- 持續效果回合數稽核：烏龜3/查封3/神明5/監獄2/醫院1 ---------- */
(function () {
  function settle(g) { var guard = 0; while (g.pending && guard++ < 5) E.apply(g, g.turn, { type: 'decline' }); }
  function twoP() {
    var g = E.newGame({ players: [{ name: '甲', ai: 0 }, { name: '乙', ai: 0 }], seed: 777, godsEnabled: [] });
    g.order = [0, 1]; g.turnIdx = 0; g.turn = 0; g.phase = 'roll'; g.round = 1; g.turtleCounted = false;
    g.players.forEach(function (p) { p.pos = 0; p.cards = []; p.cash = 15000; });
    g.godsOnMap = []; g.roadblocks = [];
    return g;
  }
  // 烏龜對自己：連續3個自己回合各走1步，第4回合正常（遙控骰子驗證步數）
  var g = twoP(); give(g, 0, 'turtle');
  ok(E.apply(g, 0, { type: 'card', card: 'turtle', target: 0 }).ok && g.players[0].turtle === 3, '烏龜3：對自己剩3回合');
  give(g, 0, 'dice');
  ok(!E.apply(g, 0, { type: 'card', card: 'dice', steps: 6 }).ok, '烏龜3：期間遙控骰子禁用');
  for (var k = 1; k <= 3; k++) {
    var before = g.players[0].pos;
    E.apply(g, 0, { type: 'roll' }); settle(g);
    ok(g.players[0].pos === (before + 1) % 16 && g.players[0].turtle === 3 - k, '烏龜3：第' + k + '回合走1步、剩' + (3 - k));
    if (g.turn === 1) { E.apply(g, 1, { type: 'roll' }); settle(g); } // 對手回合不扣
    ok(g.players[0].turtle === 3 - k, '烏龜3：對手回合不扣（第' + k + '輪後）');
  }
  g.players[0].pos = 0; g.players[0].cards = ['dice'];
  E.apply(g, 0, { type: 'card', card: 'dice', steps: 6 }); settle(g);
  ok(g.players[0].pos === 6, '烏龜3：第4回合恢復正常步數');
  // 烏龜對別人＋監獄回合不扣
  g = twoP(); give(g, 0, 'turtle'); E.apply(g, 0, { type: 'card', card: 'turtle', target: 1 });
  E.apply(g, 0, { type: 'roll' }); settle(g);
  g.players[1].jail = 1; var pos1 = g.players[1].pos;
  E.apply(g, 1, { type: 'roll' }); settle(g); // 服刑跳過
  ok(g.players[1].pos === pos1 && g.players[1].turtle === 3, '烏龜3：監獄跳過回合不扣');
  E.apply(g, 0, { type: 'roll' }); settle(g);
  E.apply(g, 1, { type: 'roll' }); settle(g);
  ok(g.players[1].pos === (pos1 + 1) % 16 && g.players[1].turtle === 2, '烏龜3：出獄後第一回合走1步');
  // 停留卡不扣烏龜（原地停一回合沒移動；下個自己回合擲骰才扣）
  g = twoP(); g.players[0].turtle = 3; g.players[0].pos = landIdx(g, 0); give(g, 0, 'stay');
  E.apply(g, 0, { type: 'card', card: 'stay' });
  ok(g.players[0].turtle === 3 && g.turn === 1, '烏龜3：停留卡原地停一回合不扣、換對手');
  E.apply(g, 1, { type: 'roll' }); settle(g);
  ok(g.turn === 0 && g.players[0].turtle === 3, '烏龜3：對手回合後烏龜仍剩3');
  var rTurtle = E.apply(g, 0, { type: 'roll' }); settle(g);
  ok(rTurtle.events.some(function (e) { return e.type === 'turtleMove' && e.left === 2; }) && g.players[0].turtle === 2, '烏龜3：停留後下回合走1步才扣');
  // 同點再擲同回合也只走1步、不重複扣（4人2顆）
  g = setup(); g.players[0].turtle = 3; g.players[0].pos = 0;
  forceDice(g, 0, 3, 3); settle(g);
  ok(g.players[0].pos === 1 && g.players[0].turtle === 2, '烏龜3：同點第一擲走1步扣1');
  E.apply(g, 0, { type: 'end' }); // extraRoll 回到 roll
  forceDice(g, 0, 4, 2); settle(g);
  ok(g.players[0].pos === 2 && g.players[0].turtle === 2, '烏龜3：同回合再擲也走1步、不重複扣');
  // 查封3：地主結束自己回合扣1，扣滿3次才解除
  g = setup(); var li = landIdx(g, 2); g.tiles[li].owner = 1; g.tiles[li].level = 1; g.tiles[li].buildCosts = [500];
  give(g, 0, 'seal'); E.apply(g, 0, { type: 'card', card: 'seal', tile: li });
  ok(g.tiles[li].sealed === 3, '查封3：封3回合');
  [2, 1, 0].forEach(function (left, i) {
    g.turn = 1; g.turnIdx = 1; g.phase = 'act'; g.pending = null;
    E.apply(g, 1, { type: 'end' });
    ok(g.tiles[li].sealed === left, '查封3：地主第' + (i + 1) + '回合結束剩' + left);
  });
  // 神明5：附身當回合算第1回合，結束自己回合扣1，扣滿5次離開
  g = setup(); g.players[0].god = { type: 'wealth', left: 5 };
  for (var gi = 1; gi <= 5; gi++) {
    g.turn = 0; g.turnIdx = 0; g.phase = 'act'; g.pending = null;
    E.apply(g, 0, { type: 'end' });
    ok(gi < 5 ? (g.players[0].god && g.players[0].god.left === 5 - gi) : !g.players[0].god, '神明5：第' + gi + '回合結束' + (gi < 5 ? '剩' + (5 - gi) : '離開'));
  }
  // 監獄2：跳過2個自己回合，第3回合可移動
  g = twoP(); g.players[0].jail = 2; g.players[0].pos = 4;
  E.apply(g, 0, { type: 'roll' }); settle(g);
  ok(g.players[0].pos === 4 && g.players[0].jail === 1, '監獄2：第1回合服刑剩1');
  E.apply(g, 1, { type: 'roll' }); settle(g);
  E.apply(g, 0, { type: 'roll' }); settle(g);
  ok(g.players[0].pos === 4 && g.players[0].jail === 0, '監獄2：第2回合服刑完');
  E.apply(g, 1, { type: 'roll' }); settle(g);
  g.players[0].cards = ['dice']; E.apply(g, 0, { type: 'card', card: 'dice', steps: 3 }); settle(g);
  ok(g.players[0].pos === 7, '監獄2：第3回合可移動');
  // 醫院1：跳過1回合，下一回合可移動
  g = twoP(); g.players[0].hospital = 1; g.players[0].pos = 4;
  E.apply(g, 0, { type: 'roll' }); settle(g);
  ok(g.players[0].pos === 4 && g.players[0].hospital === 0, '醫院1：跳過1回合出院');
  E.apply(g, 1, { type: 'roll' }); settle(g);
  g.players[0].cards = ['dice']; E.apply(g, 0, { type: 'card', card: 'dice', steps: 3 }); settle(g);
  ok(g.players[0].pos === 7, '醫院1：下一回合可移動');
})();


/* ---------- 購地卡只能買腳下地：不自動詢問、行動前自己點卡 ---------- */
(function () {
  function twoP() {
    var g = E.newGame({ players: [{ name: '甲' }, { name: '乙', ai: 2 }], seed: 11, godsEnabled: [] });
    g.order = [0, 1]; g.turnIdx = 0; g.turn = 0; g.phase = 'roll'; g.pending = null; g.godsOnMap = [];
    g.players.forEach(function (pl) { pl.cards = []; pl.cash = 15000; pl.pos = 0; });
    return g;
  }
  var g, li, r;
  // 不在別人地上：起點/自己地/空地都不可用、不扣卡；指定別格拒絕
  g = twoP(); li = landIdx(g, 0); g.tiles[li].owner = 1; g.players[0].cards = ['deed'];
  r = E.apply(g, 0, { type: 'card', card: 'deed' });
  ok(!r.ok && r.error === 'deedNotStanding' && g.players[0].cards.indexOf('deed') >= 0, '購地腳下：站在起點不可用、不扣卡');
  r = E.apply(g, 0, { type: 'card', card: 'deed', tile: li });
  ok(!r.ok && r.error === 'deedCurrentOnly' && g.tiles[li].owner === 1, '購地腳下：指定別格拒絕');
  g.players[0].pos = li; g.tiles[li].owner = 0;
  ok(!E.apply(g, 0, { type: 'card', card: 'deed' }).ok, '購地腳下：自己地不可用');
  g.tiles[li].owner = -1;
  ok(!E.apply(g, 0, { type: 'card', card: 'deed' }).ok, '購地腳下：空地不可用');
  // 站別人有房地：不用指定格直接買、房子保留
  g = twoP(); li = landIdx(g, 1); g.tiles[li].owner = 1; g.tiles[li].level = 2; g.tiles[li].buildCosts = [500, 500];
  g.players[0].pos = li; g.players[0].cards = ['deed'];
  var dq = E.deedPriceOf(g, g.tiles[li]);
  r = E.apply(g, 0, { type: 'card', card: 'deed' });
  ok(r.ok && g.tiles[li].owner === 0 && g.tiles[li].level === 2 && g.players[0].cash === 15000 - dq.total && g.phase === 'roll', '購地腳下：行動前點卡買下含房子、仍可擲骰');
  // 2人時機：移動停別人地照付租、不跳購地詢問；下一回合行動前還站該地可買
  g = twoP(); li = landIdx(g, 2); g.tiles[li].owner = 1; g.tiles[li].level = 1; g.tiles[li].buildCosts = [500];
  g.players[0].cards = ['dice', 'deed']; g.players[0].pos = (li - 2 + 16) % 16;
  var rent = E.rentOf(g, li, 0);
  r = E.apply(g, 0, { type: 'card', card: 'dice', steps: 2 });
  ok(r.ok && !g.pending && g.players[0].cash === 15000 - rent && g.turn === 1, '購地時機：停別人地照付租、不跳詢問、自動換人');
  g.players[1].cards = ['dice']; var p1pos = g.players[1].pos;
  E.apply(g, 1, { type: 'card', card: 'dice', steps: 1 });
  if (g.pending) E.apply(g, 1, { type: 'decline' });
  ok(g.turn === 0 && g.phase === 'roll' && g.players[0].pos === li, '購地時機：下一回合還站在該地');
  r = E.apply(g, 0, { type: 'card', card: 'deed' });
  ok(r.ok && g.tiles[li].owner === 0 && g.phase === 'roll', '購地時機：行動前買下再擲骰');
  // 電腦：站別人集區最後一塊才買；沒站不買
  g = twoP(); var lands = g.tiles.map(function (t, i) { return { t: t, i: i }; }).filter(function (x) { return x.t.type === 'land'; });
  var d0 = lands[0].t.district, same = lands.filter(function (x) { return x.t.district === d0; });
  same.forEach(function (x, k) { x.t.owner = k === same.length - 1 ? 1 : 0; });
  var last = same[same.length - 1]; last.t.level = 3; last.t.buildCosts = [500, 500, 500];
  g.players[0].cards = ['deed']; g.players[0].pos = 0;
  ok(E.think(g, 0, 2).card !== 'deed', '購地電腦：沒站在別人地不買');
  g.players[0].pos = last.i;
  var ai = E.think(g, 0, 2);
  ok(ai.card === 'deed' && ai.tile === last.i, '購地電腦：站腳下集區最後一塊行動前買');
})();


/* ---------- 抽卡稽核＋丟棄卡片 ---------- */
(function () {
  function twoP() {
    var g = E.newGame({ players: [{ name: '甲', ai: 0 }, { name: '乙', ai: 2 }], seed: 4242, godsEnabled: [] });
    g.order = [0, 1]; g.turnIdx = 0; g.turn = 0; g.phase = 'roll'; g.pending = null; g.godsOnMap = []; g.roadblocks = [];
    g.players.forEach(function (pl) { pl.cards = []; pl.cash = 15000; pl.pos = 0; pl.god = null; });
    return g;
  }
  // 別人過起點：只有移動者抽卡，另一人手牌不變
  var g = twoP(); g.players[1].pos = 14; g.players[1].cards = ['stay'];
  g.turn = 1; g.turnIdx = 1; g.players[1].cards = ['dice', 'stay'];
  var r = E.apply(g, 1, { type: 'card', card: 'dice', steps: 3 }); // 14->15->0(過起點抽卡)->1
  var draws = r.events.filter(function (e) { return e.type === 'cardDraw'; });
  ok(r.ok && draws.length === 1 && draws[0].seat === 1 && draws[0].reason === 'passStart', '抽卡稽核：別人過起點只有移動者抽（reason=passStart）');
  ok(g.players[0].cards.length === 0, '抽卡稽核：別人過起點，我手牌不變');
  // 滿手過起點：cardFull 帶 reason、手牌不增
  g = twoP(); g.players[0].pos = 15; g.players[0].cards = ['dice', 'stay', 'free', 'pardon', 'trap'];
  r = E.apply(g, 0, { type: 'card', card: 'dice', steps: 2 }); // 用掉1張剩4，過起點抽回5
  ok(g.players[0].cards.length === 5, '抽卡稽核：用卡後過起點補抽到5');
  // 丟棄：行動前可丟、不耗回合、滿手丟掉能再抽
  g = twoP(); g.players[0].cards = ['stay','stay'].concat(Array(8).fill('free')); g.players[0].pos = 15;
  r = E.apply(g, 0, { type: 'discard', card: 'stay' });
  ok(r.ok && g.players[0].cards.length === 9 && g.turn === 0 && g.phase === 'roll', '丟棄：行動前丟一張、不耗回合仍可擲骰');
  ok(r.events.some(function (e) { return e.type === 'cardDiscard' && e.seat === 0 && e.card === 'stay'; }), '丟棄：事件 cardDiscard 對象正確');
  ok(E.legalActions(g, 0).indexOf('discard') >= 0, '丟棄：legalActions 有 discard');
  r = E.apply(g, 0, { type: 'discard', card: 'dice' });
  ok(!r.ok && g.players[0].cards.length === 9, '丟棄：沒這張卡拒絕不改狀態');
  // 丟掉後過起點能抽新卡（遙控骰子走2步過起點）
  g.players[0].cards = ['dice', 'free', 'pardon', 'trap'];
  r = E.apply(g, 0, { type: 'card', card: 'dice', steps: 2 });
  ok(r.events.some(function (e) { return e.type === 'cardDraw' && e.seat === 0 && e.reason === 'passStart'; }), '丟棄：騰出位置後過起點抽到新卡');
  // 移動後不能丟（2人 phase act pending 時）
  g = twoP(); var li = landIdx(g, 0); g.players[0].pos = (li - 1 + 16) % 16; g.players[0].cards = ['dice', 'stay'];
  E.apply(g, 0, { type: 'card', card: 'dice', steps: 1 });
  if (g.pending && g.turn === 0) { r = E.apply(g, 0, { type: 'discard', card: 'stay' }); ok(!r.ok, '丟棄：移動後待決定時不可丟'); }
  // 電腦滿手重複卡：think 丟棄
  g = twoP(); g.players[0].cards = ['stay','stay'].concat(Array(8).fill('free'));
  var ai = E.think(g, 0, 2);
  ok(ai.type === 'discard' && ai.card === 'stay', '丟棄：電腦滿手丟重複卡');
  // 福神：回合開始抽卡給福神本人（別人回合結束觸發）
  g = E.newGame({ players: [{ name: '甲', ai: 0 }, { name: '乙', ai: 2 }], seed: 99 });
  g.order = [0, 1]; g.turnIdx = 0; g.turn = 0; g.phase = 'roll'; g.pending = null; g.godsOnMap = []; g.roadblocks = [];
  g.players.forEach(function (pl) { pl.cards = []; pl.cash = 15000; pl.pos = 5; pl.god = null; });
  g.players[1].god = { type: 'fortune', left: 5 };
  g.players[0].cards = ['dice'];
  r = E.apply(g, 0, { type: 'card', card: 'dice', steps: 1 });
  if (g.pending) r = { events: r.events.concat(E.apply(g, 0, { type: 'decline' }).events || []) };
  draws = r.events.filter(function (e) { return e.type === 'cardDraw' && e.reason === 'fortune'; });
  ok(draws.length === 1 && draws[0].seat === 1 && g.players[1].cards.length === 1 && g.players[0].cards.length === 0, '抽卡稽核：福神回合開始抽卡給福神本人');
})();


/* ---------- 地皮連動稽核 ---------- */
(function () {
  function twoP(mult, round) {
    var g = E.newGame({ players: [{ name: '甲', ai: 0 }, { name: '乙', ai: 2 }], seed: 31337, godsEnabled: [], priceMult: mult || 1 });
    g.order = [0, 1]; g.turnIdx = 0; g.turn = 0; g.phase = 'roll'; g.pending = null; g.godsOnMap = []; g.roadblocks = [];
    if (round) g.round = round;
    g.players.forEach(function (pl) { pl.cards = []; pl.cash = 100000; pl.pos = 0; pl.god = null; });
    return g;
  }
  // 逐房級：集滿×2、窮神再×2，實際收費＝rentOf
  [0,1,2,3,4].forEach(function (lv) {
    var g = twoP(2, 11); // 物價 2倍×1.1=220
    var lands = g.tiles.map(function (t, i) { return { t: t, i: i }; }).filter(function (x) { return x.t.type === 'land'; });
    var d = lands[0].t.district, same = lands.filter(function (x) { return x.t.district === d; });
    same.forEach(function (x) { x.t.owner = 1; });
    var target = same[0]; target.t.level = lv; target.t.buildCosts = Array(lv).fill(0); // 免費蓋的房
    var raw = E.priceOf(g, target.t) * 0.1 * E.RENT_MULT[lv];
    ok(E.rentOf(g, target.i, 0) === Math.round(raw * 2 / 10) * 10, '地皮：集滿×2 房級' + lv + '（物價220）');
    g.players[0].god = { type: 'poor', left: 5 };
    ok(E.rentOf(g, target.i, 0) === Math.round(raw * 4 / 10) * 10, '地皮：集滿＋窮神＝×4 房級' + lv);
    g.players[0].god = null;
    // 實際走過去收費
    g.players[0].pos = (target.i - 1 + 16) % 16; g.players[0].cards = ['dice'];
    var cash0 = g.players[0].cash, rent = E.rentOf(g, target.i, 0);
    var r = E.apply(g, 0, { type: 'card', card: 'dice', steps: 1 });
    ok(r.ok && g.players[0].cash === cash0 - rent, '地皮：實際收費＝顯示過路費 房級' + lv);
    // 資產估值＝購地總價（含免費房價值）
    ok(E.assetsOf(g, 1) === same.reduce(function (a, x) { return a + E.deedPriceOf(g, x.t).total; }, 0), '地皮：資產估值＝購地總價 房級' + lv);
  });
  // 查封/財神/免費卡：不收租
  [['sealed', function (g, t) { t.sealed = 2; }], ['wealth', function (g) { g.players[0].god = { type: 'wealth', left: 5 }; }]].forEach(function (pair) {
    var g = twoP(); var li = landIdx(g, 0); g.tiles[li].owner = 1; g.tiles[li].level = 4;
    pair[1](g, g.tiles[li]);
    g.players[0].pos = (li - 1 + 16) % 16; g.players[0].cards = ['dice'];
    var cash0 = g.players[0].cash;
    E.apply(g, 0, { type: 'card', card: 'dice', steps: 1 });
    ok(g.players[0].cash === cash0, '地皮：' + pair[0] + ' 不收過路費');
  });
  var g = twoP(); var li = landIdx(g, 0); g.tiles[li].owner = 1; g.tiles[li].level = 4;
  g.players[0].pos = (li - 1 + 16) % 16; g.players[0].cards = ['dice', 'free'];
  var cash0 = g.players[0].cash;
  E.apply(g, 0, { type: 'card', card: 'dice', steps: 1 });
  ok(g.pending && g.pending.kind === 'freeCard' && g.pending.rent === E.rentOf(g, li, 0), '地皮：免費卡詢問金額＝過路費');
  E.apply(g, 0, { type: 'freeCard' });
  ok(g.players[0].cash === cash0, '地皮：免費卡抵掉過路費');
  // 買地 pending 價格含物價
  g = twoP(3, 21); li = landIdx(g, 0);
  g.players[0].pos = (li - 1 + 16) % 16; g.players[0].cards = ['dice'];
  E.apply(g, 0, { type: 'card', card: 'dice', steps: 1 });
  ok(g.pending && g.pending.kind === 'buy' && g.pending.price === E.priceOf(g, g.tiles[li]), '地皮：買地價格含物價指數');
})();

/* ---------- 停留卡新版：原地停一回合、不擲、不觸發腳下格 ---------- */
(function () {
  function settle(g) { var guard = 0; while (g.pending && guard++ < 5) E.apply(g, g.turn, { type: 'decline' }); }
  function twoP() {
    var g = E.newGame({ players: [{ name: '甲', ai: 0 }, { name: '乙', ai: 0 }], seed: 4242, godsEnabled: [] });
    g.order = [0, 1]; g.turnIdx = 0; g.turn = 0; g.phase = 'roll'; g.round = 1; g.turtleCounted = false;
    g.players.forEach(function (p) { p.pos = 0; p.cards = []; p.cash = 15000; p.god = null; p.jail = 0; p.hospital = 0; p.turtle = 0; });
    g.godsOnMap = []; g.roadblocks = []; g.pending = null;
    return g;
  }
  // 站別人地：不重付租
  var g = twoP(); var li = landIdx(g, 2);
  g.tiles[li].owner = 1; g.tiles[li].level = 4; g.tiles[li].buildCosts = [500,500,500,500];
  g.players[0].pos = li; give(g, 0, 'stay');
  var c0 = g.players[0].cash, c1 = g.players[1].cash;
  var r = E.apply(g, 0, { type: 'card', card: 'stay' });
  ok(r.ok && g.players[0].cash === c0 && g.players[1].cash === c1 && g.players[0].pos === li && g.turn === 1, '停留新版：站別人旅館不重付租、原地換人');
  ok(r.events.some(function (e) { return e.type === 'stay' && e.seat === 0; }) && !r.events.some(function (e) { return e.type === 'dice' || e.type === 'move' || e.type === 'rent'; }), '停留新版：stay事件、無擲骰無移動無租金事件');
  ok(g.players[0].cards.indexOf('stay') < 0, '停留新版：卡片消耗');
  // 下回合正常擲骰
  E.apply(g, 1, { type: 'roll' }); settle(g);
  ok(g.turn === 0 && g.phase === 'roll', '停留新版：對手走完回自己擲骰階段');
  var before = g.players[0].pos; E.apply(g, 0, { type: 'roll' }); settle(g);
  ok(g.players[0].pos !== before, '停留新版：下回合正常移動');
  // 站自己地：不蓋房詢問
  g = twoP(); li = landIdx(g, 1); g.tiles[li].owner = 0; g.tiles[li].level = 1; g.tiles[li].buildCosts = [500];
  g.players[0].pos = li; give(g, 0, 'stay'); c0 = g.players[0].cash;
  r = E.apply(g, 0, { type: 'card', card: 'stay' });
  ok(r.ok && !g.pending && g.tiles[li].level === 1 && g.players[0].cash === c0 && g.turn === 1, '停留新版：站自己地不蓋房、不扣錢');
  // 土地公附身站別人地：不觸發免費蓋房；神明照扣1
  g = twoP(); li = landIdx(g, 3); g.tiles[li].owner = 1; g.tiles[li].level = 1; g.tiles[li].buildCosts = [500];
  g.players[0].pos = li; g.players[0].god = { type: 'land', left: 5 }; give(g, 0, 'stay');
  r = E.apply(g, 0, { type: 'card', card: 'stay' });
  ok(r.ok && g.tiles[li].level === 1, '停留新版：土地公不觸發免費蓋房');
  ok(g.players[0].god && g.players[0].god.left === 4, '停留新版：神明照扣1回合（5→4）');
  // 神明剩1：停留後離身
  g = twoP(); g.players[0].god = { type: 'wealth', left: 1 }; give(g, 0, 'stay');
  E.apply(g, 0, { type: 'card', card: 'stay' });
  ok(!g.players[0].god, '停留新版：神明剩1回合停留後離身');
  // 機會/命運/警察局/起點：都不觸發
  ['chance', 'fate', 'police', 'start'].forEach(function (type) {
    var gg = twoP(); var idx = tileIdx(gg, function (t) { return t.type === type; });
    gg.players[0].pos = idx; give(gg, 0, 'stay');
    var cash = gg.players[0].cash, cards = gg.players[0].cards.length;
    var rr = E.apply(gg, 0, { type: 'card', card: 'stay' });
    ok(rr.ok && gg.players[0].pos === idx && gg.players[0].cash === cash && gg.players[0].jail === 0 && gg.turn === 1, '停留新版：站' + type + '不觸發');
    ok(gg.players[0].cards.length === cards - 1, '停留新版：站' + type + '不抽卡（只消耗停留卡）');
  });
  // 監獄/醫院中不可用、卡不消耗
  g = twoP(); g.players[0].jail = 2; give(g, 0, 'stay');
  ok(!E.apply(g, 0, { type: 'card', card: 'stay' }).ok && g.players[0].cards.indexOf('stay') >= 0 && g.turn === 0, '停留新版：監獄中不可用、不耗卡');
  g = twoP(); g.players[0].hospital = 1; give(g, 0, 'stay');
  ok(!E.apply(g, 0, { type: 'card', card: 'stay' }).ok && g.players[0].cards.indexOf('stay') >= 0, '停留新版：醫院中不可用、不耗卡');
  // 移動後不可用（3人 act）
  g = E.newGame({ players: [{name:'甲'},{name:'乙'},{name:'丙'}], seed: 5, godsEnabled: [] });
  g.order = [0,1,2]; g.turnIdx = 0; g.turn = 0; g.phase = 'act'; g.players[0].cards = ['stay'];
  ok(!E.apply(g, 0, { type: 'card', card: 'stay' }).ok, '停留新版：3人移動後不可用');
  g.phase = 'roll';
  r = E.apply(g, 0, { type: 'card', card: 'stay' });
  ok(r.ok && g.turn === 1 && g.phase === 'roll', '停留新版：3人行動前用直接換人、不用按結束');
  // 電腦：壞神附身會用停留耗回合；前方高租現金緊會避
  g = twoP(); g.players[0].god = { type: 'poor', left: 3 }; give(g, 0, 'stay');
  var act = E.think(g, 0, 2);
  ok(act.type === 'card' && act.card === 'stay', '停留新版：電腦窮神附身用停留耗回合');
  g = twoP(); g.players[0].pos = 0; g.players[0].cash = 1000; give(g, 0, 'stay');
  for (var i = 1; i <= 6; i++) { var t = g.tiles[i]; if (t.type === 'land') { t.owner = 1; t.level = 4; t.buildCosts = [1500,1500,1500,1500]; } }
  act = E.think(g, 0, 2);
  ok(act.type === 'card' && act.card === 'stay', '停留新版：電腦前方高租現金緊用停留避一回合');
  // 電腦一般情況不用停留（不浪費回合）
  g = twoP(); give(g, 0, 'stay');
  act = E.think(g, 0, 2);
  ok(!(act.type === 'card' && act.card === 'stay'), '停留新版：電腦一般情況不用停留');
})();

/* ---------- 每圈金額＝初始資金15% ---------- */
(function () {
  // 預設依人數：2人15000→2250、3人30000→4500、4人45000→6750
  [[2, 2250], [3, 4500], [4, 6750]].forEach(function (cfg) {
    var players = []; for (var i = 0; i < cfg[0]; i++) players.push({ name: 'P' + i, ai: 0 });
    var g = E.newGame({ players: players, seed: 9, godsEnabled: [] });
    ok(E.salaryOf(g) === cfg[1] && E.view(g, 0).salary === cfg[1], '每圈15%：' + cfg[0] + '人預設領 $' + cfg[1] + '（view.salary 同步）');
  });
  // 自訂初始資金＋四捨五入到十位
  [[5000, 750], [12345, 1850], [200000, 30000]].forEach(function (cfg) {
    var g = E.newGame({ players: [{ name: '甲' }, { name: '乙' }], seed: 9, startCash: cfg[0], godsEnabled: [] });
    ok(E.salaryOf(g) === cfg[1], '每圈15%：初始 $' + cfg[0] + ' 領 $' + cfg[1] + '（四捨五入到十位）');
  });
  // 舊存檔缺 startCash：照人數預設
  var gold = E.newGame({ players: [{ name: '甲' }, { name: '乙' }, { name: '丙' }], seed: 9, godsEnabled: [] });
  delete gold.startCash;
  ok(E.salaryOf(gold) === 4500, '每圈15%：舊存檔缺初始資金照3人預設領 $4,500');
  function twoP(startCash) {
    var g = E.newGame({ players: [{ name: '甲', ai: 0 }, { name: '乙', ai: 0 }], seed: 777, startCash: startCash, godsEnabled: [] });
    g.order = [0, 1]; g.turnIdx = 0; g.turn = 0; g.phase = 'roll'; g.round = 1;
    g.players.forEach(function (p) { p.pos = 0; p.cards = []; p.god = null; p.jail = 0; p.hospital = 0; p.turtle = 0; });
    g.godsOnMap = []; g.roadblocks = []; g.pending = null; g.log = [];
    return g;
  }
  // 經過起點：領15%、事件帶實際金額與 base、抽卡
  var g = twoP(15000); g.players[0].pos = 15; give(g, 0, 'dice');
  var c0 = g.players[0].cash;
  var r = E.apply(g, 0, { type: 'card', card: 'dice', steps: 2 }); // 15→0(領)→1
  var ev = r.events.filter(function (e) { return e.type === 'passStart'; })[0];
  ok(r.ok && g.players[0].cash === c0 + 2250 && ev && ev.amount === 2250 && ev.base === 2250, '每圈15%：經過起點實領 $2,250、事件金額正確');
  // 剛好停在起點：只領一次、不重複
  g = twoP(15000); g.players[0].pos = 14; give(g, 0, 'dice'); c0 = g.players[0].cash;
  r = E.apply(g, 0, { type: 'card', card: 'dice', steps: 2 }); // 14→15→0 停起點
  ok(r.ok && g.players[0].pos === 0 && g.players[0].cash === c0 + 2250
    && r.events.filter(function (e) { return e.type === 'passStart'; }).length === 1, '每圈15%：停在起點只領一次 $2,250');
  // 財神雙倍、窮神不領（事件 amount 0、god 標明）
  g = twoP(30000); g.players[0].pos = 15; g.players[0].god = { type: 'wealth', left: 5 }; give(g, 0, 'dice'); c0 = g.players[0].cash;
  r = E.apply(g, 0, { type: 'card', card: 'dice', steps: 2 });
  ev = r.events.filter(function (e) { return e.type === 'passStart'; })[0];
  ok(g.players[0].cash === c0 + 9000 && ev.amount === 9000 && ev.base === 4500 && ev.god === 'wealth', '每圈15%：財神雙倍（初始3萬→領 $9,000）');
  g = twoP(30000); g.players[0].pos = 15; g.players[0].god = { type: 'poor', left: 5 }; give(g, 0, 'dice'); c0 = g.players[0].cash;
  r = E.apply(g, 0, { type: 'card', card: 'dice', steps: 2 });
  ev = r.events.filter(function (e) { return e.type === 'passStart'; })[0];
  ok(g.players[0].cash === c0 && ev.amount === 0 && ev.base === 4500 && ev.god === 'poor', '每圈15%：窮神不領（事件 amount=0）');
  // 自訂初始資金實領（四捨五入）
  g = twoP(12345); g.players[0].pos = 15; give(g, 0, 'dice'); c0 = g.players[0].cash;
  E.apply(g, 0, { type: 'card', card: 'dice', steps: 2 });
  ok(g.players[0].cash === c0 + 1850, '每圈15%：自訂初始 $12,345 實領 $1,850');
})();

/* ---------- 3/4人比照2人逐項檢查 ---------- */
[3,4].forEach(function (n) {
  function mk(bank) {
    var ps=[]; for(var i=0;i<n;i++) ps.push({name:'P'+i,ai:i?2:0,color:i===0?'pink':i===1?'pink':undefined});
    var g=E.newGame({players:ps,seed:21,godsEnabled:[],bankEnabled:bank});
    g.order=ps.map(function(_,i){return i;}); g.turnIdx=0; g.turn=0; g.phase='roll'; g.pending=null; g.godsOnMap=[];
    g.players.forEach(function(pl){pl.cards=[];});
    return g;
  }
  var g=mk(false);
  ok(g.players[0].color==='pink' && new Set(g.players.map(function(p){return p.color;})).size===n, n+'人檢查：代表色選色+撞色錯開不重複');
  ok(new Set(g.startPositions).size===n, n+'人檢查：開局隨機站位不重複');
  ok(g.tiles.filter(function(t){return t.type==='chance';}).length===1 && !g.bankEnabled, n+'人檢查：機會一格、預設無銀行');
  ok(mk(true).bankEnabled && mk(true).tiles.some(function(t){return t.type==='bank';}), n+'人檢查：選有銀行才有銀行格');
  // 卡片行動前、移動後不可用、自動結束
  g=mk(false); give(g,0,'turtle');
  ok(E.apply(g,0,{type:'card',card:'turtle',target:1}).ok && g.turn===0, n+'人檢查：卡片行動前可用');
  g.players[0].cards=['dice','trap']; var li=landIdx(g,0); g.players[0].pos=(li-2+g.tiles.length)%g.tiles.length;
  E.apply(g,0,{type:'card',card:'dice',steps:2});
  ok(g.pending && g.pending.kind==='buy' && !E.apply(g,0,{type:'card',card:'trap',target:1}).ok, n+'人檢查：移動後不可用卡');
  ok(E.apply(g,0,{type:'decline'}).ok && g.turn===1 && g.phase==='roll', n+'人檢查：選完自動結束換人');
  // 免費/免罪觸發
  g=mk(false); li=landIdx(g,2); g.tiles[li].owner=1; g.tiles[li].level=2; g.players[0].cards=['dice','free']; g.players[0].pos=(li-2+g.tiles.length)%g.tiles.length;
  E.apply(g,0,{type:'card',card:'dice',steps:2});
  ok(g.pending && g.pending.kind==='freeCard' && E.apply(g,0,{type:'freeCard'}).ok && g.turn===1, n+'人檢查：免費卡觸發詢問+自動換人');
  g=mk(false); var pol=tileIdx(g,function(t){return t.type==='police';}); g.players[0].cards=['dice','pardon']; g.players[0].pos=(pol-2+g.tiles.length)%g.tiles.length;
  E.apply(g,0,{type:'card',card:'dice',steps:2});
  ok(g.pending && g.pending.kind==='pardonUse' && E.apply(g,0,{type:'decline'}).ok && g.turn===1, n+'人檢查：免罪卡觸發詢問+自動換人');
  // 購地只買腳下、烏龜三回合、停留、請神、丟棄
  g=mk(false); li=landIdx(g,1); g.tiles[li].owner=1; g.players[0].pos=li; g.players[0].cards=['deed'];
  ok(!E.apply(g,0,{type:'card',card:'deed',tile:landIdx(g,2)}).ok && E.apply(g,0,{type:'card',card:'deed'}).ok && g.tiles[li].owner===0, n+'人檢查：購地只買腳下');
  g=mk(false); g.players[0].cards=['turtle']; E.apply(g,0,{type:'card',card:'turtle',target:0});
  ok(g.players[0].turtle===3, n+'人檢查：烏龜三回合');
  g=mk(false); g.players[0].cards=['stay']; var pos0=g.players[0].pos;
  ok(E.apply(g,0,{type:'card',card:'stay'}).ok && g.players[0].pos===pos0 && g.turn===1, n+'人檢查：停留原地一回合');
  g=mk(false); g.godsEnabled=['land']; g.godCooldown.land=0; g.players[0].cards=['sendgod'];
  ok(E.apply(g,0,{type:'card',card:'sendgod',mode:'invite',god:'land'}).ok && g.players[0].god.type==='land', n+'人檢查：請神送神卡指定請神');
  g=mk(false); g.players[0].cards=['trap','trap','trap','trap','trap'];
  ok(E.apply(g,0,{type:'discard',card:'trap'}).ok && g.players[0].cards.length===4 && g.turn===0, n+'人檢查：丟棄卡不耗回合');
  // 對手卡片公開 + 每圈15%
  g=mk(false); g.players[1].cards=['trap'];
  ok(E.view(g,0).players[1].cards.indexOf('trap')>=0, n+'人檢查：對手卡片公開');
  ok(E.salaryOf(g)===(n===3?4500:6750), n+'人檢查：每圈初始資金15%');
});


/* ---------- 卡片商店＋飛彈卡＋手牌上限10 ---------- */
(function () {
  [2,3,4].forEach(function (n) {
    var players=[]; for(var i=0;i<n;i++) players.push({name:'P'+i,ai:0});
    var g=E.newGame({players:players,seed:11});
    ok(g.shopEnabled && g.tiles.filter(function(t){return t.type==='shop';}).length===1, n+'人商店：預設開、商店格一格');
    var gOff=E.newGame({players:players,seed:11,shopEnabled:false});
    ok(!gOff.shopEnabled && !gOff.tiles.some(function(t){return t.type==='shop';}), n+'人商店：選無商店該格變土地');
  });
  var g=setup(), shopIdx=tileIdx(g,function(t){return t.type==='shop';});
  g.players[0].pos=shopIdx; g.phase='act'; g.pending={kind:'shop',tile:shopIdx,acts:0}; g.players[0].cards=[]; g.players[0].cash=10000;
  var r=E.apply(g,0,{type:'shopBuy',card:'missile'});
  ok(r.ok && g.players[0].cash===6000 && g.players[0].cards.indexOf('missile')>=0 && g.pending.kind==='shop', '商店：買飛彈4000、買完還在商店可續買賣');
  r=E.apply(g,0,{type:'shopSell',card:'missile'});
  ok(r.ok && g.players[0].cash===8000 && !g.players[0].cards.length, '商店：賣出半價2000');
  g.round=11; ok(E.cardPriceOf(g,'missile')===4400 && E.cardSellPriceOf(g,'missile')===2200, '商店：價格跟物價指數漲（110→飛彈4400/賣2200）');
  g.round=1; g.players[0].cards=Array(10).fill('free');
  ok(!E.apply(g,0,{type:'shopBuy',card:'trap'}).ok, '商店：手牌滿10張不能買');
  g.players[0].cards=[]; g.players[0].cash=100;
  ok(!E.apply(g,0,{type:'shopBuy',card:'trap'}).ok && g.players[0].cash===100, '商店：現金不足拒絕不扣錢');
  ok(E.apply(g,0,{type:'decline'}).ok && g.turn===1, '商店：離開商店自動換人');
  // 電腦：簡單不買賣、厲害會買
  g=setup(); shopIdx=tileIdx(g,function(t){return t.type==='shop';}); g.players[0].pos=shopIdx; g.phase='act'; g.pending={kind:'shop',tile:shopIdx,acts:0}; g.players[0].cards=[]; g.players[0].cash=20000;
  ok(E.think(g,0,1).type==='decline', '商店：簡單電腦不買賣直接離開');
  var hardAct=E.think(g,0,3);
  ok(hardAct.type==='shopBuy' && hardAct.card==='missile', '商店：厲害電腦會買飛彈卡');
  // 飛彈：人送醫院、建築夷平、土地保留
  g=setup(); var li=landIdx(g,3); g.tiles[li].owner=1; g.tiles[li].level=4; g.tiles[li].buildCosts=[500,500,500,500]; g.tiles[li].sealed=2;
  g.players[1].pos=li; g.players[0].cards=['missile']; g.phase='roll';
  r=E.apply(g,0,{type:'card',card:'missile',tile:li});
  ok(r.ok && g.tiles[li].level===0 && g.tiles[li].owner===1 && g.players[1].hospital===1, '飛彈：建築夷為平地、土地保留、人送醫院1回合');
  ok(r.events.some(function(e){return e.type==='missile' && e.levelBefore===4 && e.victims.indexOf(1)>=0;}), '飛彈：事件帶原房級與受害者');
  ok(!E.apply(g,0,{type:'card',card:'missile',tile:li}).ok, '飛彈：沒卡不能再打');
  g=setup(); g.players[0].cards=['missile','missile']; g.phase='roll';
  ok(!E.apply(g,0,{type:'card',card:'missile',tile:99}).ok && g.players[0].cards.length===2, '飛彈：格號不合法拒絕不扣卡');
  ok(E.apply(g,0,{type:'card',card:'missile',tile:g.players[0].pos}).ok && g.players[0].hospital===1, '飛彈：打自己站的格自己也住院');
  // 飛彈住院逐情境：單人/多人同格/自己/監獄中/醫院中/建築+人，住院1回合、出院回原格
  function missileGame() { var gg=setup(); gg.players[0].cards=['missile']; gg.phase='roll'; return gg; }
  g=missileGame(); g.players[1].pos=5;
  r=E.apply(g,0,{type:'card',card:'missile',tile:5});
  ok(g.players[1].hospital===1 && g.players[1].pos===5 && r.events.some(function(e){return e.type==='hospital'&&e.seat===1&&e.from===5&&e.reason==='missile';}), '飛彈住院：單人住院1回合、事件帶原格（救護車載走）');
  g.turn=1; g.turnIdx=1; g.phase='roll'; var cashBefore=g.players[1].cash;
  r=E.apply(g,1,{type:'roll'});
  ok(r.events.some(function(e){return e.type==='serveHospital';}) && g.players[1].hospital===0 && g.players[1].pos===5 && g.players[1].cash===cashBefore-500, '飛彈住院：住院回合跳過付500、出院回原格');
  g=missileGame(); g.players[1].pos=5; g.players[2].pos=5; g.players[3].pos=6;
  r=E.apply(g,0,{type:'card',card:'missile',tile:5});
  ok(g.players[1].hospital===1 && g.players[2].hospital===1 && g.players[3].hospital===0, '飛彈住院：多人同格全住院、鄰格不受影響');
  g=missileGame(); g.players[0].pos=5; g.players[0].cards=['missile','pardon'];
  r=E.apply(g,0,{type:'card',card:'missile',tile:5});
  ok(g.players[0].hospital===1, '飛彈住院：打自己也住院');
  r=E.apply(g,0,{type:'card',card:'pardon'});
  ok(r.ok && g.players[0].hospital===0 && g.players[0].pos===5, '飛彈住院：免罪卡提早出院回原格');
  g=missileGame(); var jailIdx=tileIdx(g,function(t){return t.type==='police';});
  g.players[1].pos=jailIdx; g.players[1].jail=2;
  r=E.apply(g,0,{type:'card',card:'missile',tile:jailIdx});
  ok(g.players[1].hospital===1 && g.players[1].jail===0, '飛彈住院：監獄中被打改送醫院');
  g=missileGame(); g.players[1].pos=5; g.players[1].hospital=1;
  r=E.apply(g,0,{type:'card',card:'missile',tile:5});
  ok(g.players[1].hospital===1, '飛彈住院：已住院再打不疊加（仍1回合）');
  g=missileGame(); li=landIdx(g,3); g.tiles[li].owner=2; g.tiles[li].level=3; g.tiles[li].buildCosts=[500,500,500]; g.players[1].pos=li;
  r=E.apply(g,0,{type:'card',card:'missile',tile:li});
  ok(g.tiles[li].level===0 && g.tiles[li].owner===2 && g.players[1].hospital===1, '飛彈住院：建築+人同時，建築夷平且人住院');
  ok(E.HAND_MAX===10, '手牌上限10張');
})();

/* ---------- 電腦商店開關＋開局自選卡 ---------- */
(function () {
  function shopGame(aiShop) {
    var g=E.newGame({players:[{name:'甲',ai:3},{name:'乙',ai:3}],seed:5,aiShopEnabled:aiShop,startCards:[]});
    var si=tileIdx(g,function(t){return t.type==='shop';});
    g.turn=0; g.phase='act'; g.players[0].pos=si; g.players[0].cash=20000; g.players[0].cards=['stay','stay'];
    g.pending={kind:'shop',tile:si,acts:0}; return g;
  }
  ok(shopGame(undefined).aiShopEnabled===true, '電腦商店：預設開');
  ok(E.think(shopGame(true),0,1).type==='decline', '電腦商店開：簡單不買賣');
  ok(E.think(shopGame(true),0,3).type==='shopBuy', '電腦商店開：厲害會買');
  [1,2,3].forEach(function(lv){ ok(E.think(shopGame(false),0,lv).type==='decline', '電腦商店關：難度'+lv+'全部不買賣直接離開'); });
  var g=E.newGame({players:[{name:'甲'},{name:'乙',ai:2},{name:'丙',ai:3}],seed:9,startCards:['missile','trap','trap','free']});
  ok(g.players.every(function(p){return p.cards.join()==='missile,trap,trap,free';}), '開局自選：每人同份種類+張數（含電腦）');
  g=E.newGame({players:[{name:'甲'},{name:'乙'}],seed:9,startCards:Array(15).fill('trap').concat(['bad'])});
  ok(g.players.every(function(p){return p.cards.length===10;}), '開局自選：超過10張截到上限10');
  g=E.newGame({players:[{name:'甲'},{name:'乙'}],seed:9,startCards:['bad','missile']});
  ok(g.players[0].cards.join()==='missile', '開局自選：壞卡種濾掉');
  g=E.newGame({players:[{name:'甲'},{name:'乙'}],seed:9,startCards:[]});
  ok(g.players.every(function(p){return p.cards.length===0;}), '開局自選0張：不發卡');
  g=E.newGame({players:[{name:'甲'},{name:'乙'}],seed:9});
  ok(g.startCards===null && g.players.every(function(p){return p.cards.length===1;}), '沒自選：原玩法隨機1張');
  g=E.newGame({players:[{name:'甲'},{name:'乙'}],seed:9,startCardsEnabled:false,startCards:['missile']});
  ok(g.players.every(function(p){return p.cards.length===1 && p.cards[0]!=='missile' || p.cards.length===1;}) && g.startCards===null, '自選關閉：忽略選卡回隨機1張');
})();

console.log('\n通過 ' + pass + '，失敗 ' + fail);
if (fail) { console.log('失敗項目：\n- ' + failures.join('\n- ')); process.exit(1); }
