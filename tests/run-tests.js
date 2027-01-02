#!/usr/bin/env node
/* 歡樂台灣麻將／大老二 — Node 回歸測試
   用法：node tests/run-tests.js
   不用安裝任何套件；直接 require 引擎（瀏覽器與 Node 共用同一份程式）。
   目標：把台數、聽牌、吃碰槓胡優先權、結算、金額、房號、大老二規則固定住，
   之後改版（例如拆檔、加 PWA）跑一次就知道有沒有壞。 */
'use strict';

var path = require('path');
var MJ = require(path.join(__dirname, '..', 'engine.js'));
var B2 = require(path.join(__dirname, '..', 'big2-engine.js'));

var passed = 0, failed = 0;
var failures = [];
var currentSection = '';

function section(name) { currentSection = name; console.log('\n■ ' + name); }
function fail(msg) { throw new Error(msg); }
function assert(cond, msg) { if (!cond) fail(msg || '條件不成立'); }
function eq(actual, expected, msg) {
  var a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a !== e) fail((msg || '值不相等') + '：期望 ' + e + '，實際 ' + a);
}
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  ✓ ' + name);
  } catch (e) {
    failed++;
    failures.push('[' + currentSection + '] ' + name + '：' + (e && e.message || e));
    console.log('  ✗ ' + name + ' — ' + (e && e.message || e));
  }
}

/* 固定種子亂數（mulberry32），測試結果可重現 */
function seeded(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    var t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function newGame(opts) {
  opts = opts || {};
  return new MJ.Game({
    players: opts.players || [{ name: '媽媽' }, { name: '弟弟' }, { name: '妹妹' }, { name: '爸爸' }],
    roundsTotal: opts.roundsTotal || 1,
    startDealer: opts.startDealer || 0,
    rng: seeded(opts.seed || 1),
    money: opts.money || { base: 50, perTai: 20 },
    aiLevel: opts.aiLevel
  });
}
var SCORE_BASE = { melds: [], flowers: [], seatWind: 1, prevailingWind: 2, isDealer: false, dealerStreak: 0 };
function score(opts) {
  var o = {};
  Object.keys(SCORE_BASE).forEach(function (k) { o[k] = SCORE_BASE[k]; });
  Object.keys(opts || {}).forEach(function (k) { o[k] = opts[k]; });
  return MJ.scoreHand(o);
}
function itemMap(result) {
  var m = {};
  (result ? result.items : []).forEach(function (it) { m[it.name] = it.tai; });
  return m;
}

/* ============================================================
   麻將引擎：牌、聽牌、台數
   ============================================================ */
section('麻將引擎：牌與聽牌');

test('牌牆 144 張：34 種各 4 張＋8 張花', function () {
  var wall = MJ.buildWall(seeded(7));
  eq(wall.length, 144, '總張數');
  var c = {};
  wall.forEach(function (t) { c[t] = (c[t] || 0) + 1; });
  for (var t = 0; t < 34; t++) eq(c[t], 4, '第 ' + t + ' 種牌張數');
  for (var f = 34; f < 42; f++) eq(c[f], 1, '第 ' + f + ' 張花');
  assert(MJ.isFlower(34) && !MJ.isFlower(33), '花牌判斷');
});

test('牌名：萬／筒／條／風／中發白／花', function () {
  eq(MJ.tileName(0), '一萬');
  eq(MJ.tileName(9), '一筒');
  eq(MJ.tileName(17), '九筒');
  eq(MJ.tileName(18), '一條');
  eq(MJ.tileName(27), '東');
  eq(MJ.tileName(31), '中');
  eq(MJ.tileName(33), '白');
  eq(MJ.tileName(34), '春');
  eq(MJ.tileName(41), '竹');
});

test('胡牌判定：台灣 16 張（5 面子＋1 對）', function () {
  var win17 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 19, 19];
  assert(MJ.isWinningHand(win17, 0), '17 張完整手牌算胡');
  assert(!MJ.isWinningHand(win17.slice(0, 16), 0), '少一張不算胡');
  // 碰了 1 組（門前 14 張＝4 面子＋對）
  assert(MJ.isWinningHand([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 19, 19], 1), '碰 1 組後門前 14 張算胡');
  assert(!MJ.isWinningHand([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 19, 20], 1), '對子不成對不算胡');
});

test('聽牌：單吊、兩面聽', function () {
  // 123m 456m 789m 123p 456p＋9p 單吊
  eq(MJ.waitingTiles([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 19], 0), [19]);
  // 123m 456m 789m 123p 234p＋5p → 聽 2 筒、5 筒
  eq(MJ.waitingTiles([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 10, 11, 12, 13], 0), [10, 13]);
  // 已經 4 張的牌不會再等（自己手上有 4 張 19）
  var waits = MJ.waitingTiles([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 19], 0);
  assert(waits.indexOf(19) === 0 && waits.length === 1, '單吊 9 筒');
});

test('向聽數：聽牌 0、胡牌 -1、離聽牌越遠越大', function () {
  var win17 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 19, 19];
  eq(MJ.shanten(win17, 0), -1, '胡牌 17 張');
  eq(MJ.shanten(win17.slice(0, 16), 0), 0, '聽牌 16 張');
  var far = [0, 3, 6, 9, 12, 15, 18, 21, 24, 27, 28, 29, 30, 31, 32, 33];
  assert(MJ.shanten(far, 0) >= 3, '散牌向聽數較大');
  var uk = MJ.ukeire(win17.slice(0, 16), 0);
  eq(uk.kinds, 1, '聽牌進張種類');
  assert(uk.count >= 1, '聽牌進張張數');
});

test('瞇牌判定：摸牌前已聽牌、摸進自摸', function () {
  var tenpai = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 19];
  var hit = MJ.peekDrawInfo(tenpai.concat([19]), 19, 0);
  assert(hit.tenpai && hit.tsumo, '摸到 9 筒自摸');
  var miss = MJ.peekDrawInfo(tenpai.concat([5]), 5, 0);
  assert(miss.tenpai && !miss.tsumo, '摸到 6 萬沒自摸');
});

/* ============================================================
   麻將引擎：台數
   ============================================================ */
section('麻將引擎：台數');

test('大三元：門清1＋混一色4＋大三元8＋三暗刻2＋單釣1＝16 台', function () {
  var r = score({ handTiles: [31, 31, 31, 32, 32, 32, 33, 33, 33, 0, 1, 2, 3, 4, 5, 27, 27], winTile: 27 });
  eq(r.total, 16);
  eq(itemMap(r)['三暗刻'], 2);
  var m = itemMap(r);
  eq(m['大三元'], 8);
  eq(m['混一色'], 4);
  eq(m['門清'], 1);
  eq(m['單釣'], 1);
});

test('清一色：門清1＋平胡2＋清一色8＝11 台', function () {
  var r = score({ handTiles: [0, 1, 2, 3, 4, 5, 6, 7, 8, 0, 1, 2, 3, 4, 5, 8, 8], winTile: 8 });
  eq(r.total, 11);
  var m = itemMap(r);
  eq(m['清一色'], 8);
  eq(m['平胡'], 2);
  eq(m['門清'], 1);
});

test('碰碰胡：門清1＋碰碰胡4＋五暗刻8＋單釣1＝14 台', function () {
  var r = score({ handTiles: [0, 0, 0, 9, 9, 9, 18, 18, 18, 27, 27, 27, 4, 4, 4, 31, 31], winTile: 31 });
  eq(r.total, 14);
  eq(itemMap(r)['五暗刻'], 8);
  var m = itemMap(r);
  eq(m['碰碰胡'], 4);
  eq(m['三元刻'], undefined, '中只是對子不算三元刻');
});

test('門清自摸：門清自摸3＋單釣1＝4 台（不再另加自摸）', function () {
  var r = score({ handTiles: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 19, 19], winTile: 19, selfDraw: true });
  eq(r.total, 4);
  var m = itemMap(r);
  eq(m['門清自摸'], 3);
  eq(m['自摸'], undefined);
});

test('風刻：東風東（座位風與圈風同為東）合併 2 台', function () {
  var r = score({ handTiles: [27, 27, 27, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 13], winTile: 13, seatWind: 0, prevailingWind: 0 });
  eq(r.total, 4);
  var m = itemMap(r);
  eq(m['東風東'], 2);
});

test('花牌：一花1＋花槓2 加上門清1＋單釣1＝5 台', function () {
  var r = score({ handTiles: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 19, 19], winTile: 19, flowers: [34, 35, 36, 37], seatWind: 0 });
  eq(r.total, 5);
  var m = itemMap(r);
  eq(m['一花'], 1);
  eq(m['花槓'], 2);
});

test('莊家台：沒連莊 1 台、連一 3 台、連二 5 台；莊家連一自摸 7 台', function () {
  eq(MJ.dealerTaiCount(0), 1);
  eq(MJ.dealerTaiCount(1), 3);
  eq(MJ.dealerTaiCount(2), 5);
  eq(MJ.dealerTaiName(0), '莊家');
  eq(MJ.dealerTaiName(1), '莊家連一');
  var r = score({ handTiles: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 19, 19], winTile: 19, selfDraw: true, isDealer: true, dealerStreak: 1 });
  eq(r.total, 7);
  eq(itemMap(r)['莊家連一'], 3);
});

test('暗刻：手上已有三張，胡第四張去湊順子，原本的暗刻照算', function () {
  // 六筒×3、五筒暗槓、三條×3＋一二條，別人打三條：一二三條＋三條暗刻＝三暗刻
  var o = { handTiles: [14, 14, 14, 15, 15, 18, 19, 20, 20, 20, 20], winTile: 20,
    melds: [{ type: 'kong', tiles: [29, 29, 29, 29] }, { type: 'ankong', tiles: [13, 13, 13, 13] }] };
  eq(itemMap(score(o))['三暗刻'], 2);
  // 對照：手上只有兩張，靠別人的牌湊成三張，不算暗刻
  eq(itemMap(score({ handTiles: [14, 14, 14, 15, 15, 18, 19, 20, 23, 23, 23], winTile: 23, melds: o.melds }))['三暗刻'], undefined);
});

test('不是胡牌的手牌 scoreHand 回 null', function () {
  // 123m 456m 789m 123p 456p＋7p 單張：不是 5 面子＋1 對
  eq(score({ handTiles: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16], winTile: 16 }), null);
});

/* ============================================================
   麻將引擎：金額、房號、大廳、播報
   ============================================================ */
section('麻將引擎：金額、房號、大廳、播報');

test('金額：底 50＋一台 20×4 台＝130；預設值與範圍檢查', function () {
  eq(MJ.moneyAmount({ base: 50, perTai: 20 }, 4), 130);
  eq(MJ.moneyAmount({ base: 50, perTai: 20 }, 0), 50);
  var ok = MJ.normalizeMoneySettings({ base: 0, perTai: 1 });
  assert(ok.ok && ok.base === 0 && ok.perTai === 1, '底 0、一台 1 可以');
  assert(!MJ.normalizeMoneySettings({ base: 10001, perTai: 20 }).ok, '底超過 10000 不行');
  assert(!MJ.normalizeMoneySettings({ base: 50, perTai: 0 }).ok, '一台 0 不行');
  assert(!MJ.normalizeMoneySettings({ base: 50, perTai: 1001 }).ok, '一台超過 1000 不行');
  assert(!MJ.normalizeMoneySettings({ base: 10.5, perTai: 20 }).ok, '底要整數');
  eq(MJ.normalizeMoneySettings(null), { ok: true, base: 50, perTai: 20, startScore: 1000 });
});

test('房號：4 碼 1000–9999、忽略空白與 dash', function () {
  eq(MJ.normalizeRoomCode('1234'), '1234');
  eq(MJ.normalizeRoomCode(' 12-34 '), '1234');
  eq(MJ.normalizeRoomCode('0123'), null);
  eq(MJ.normalizeRoomCode('123'), null);
  eq(MJ.normalizeRoomCode('abcd'), null);
  var code = MJ.randomRoomCode(seeded(3));
  assert(/^[1-9]\d{3}$/.test(code), '亂數房號格式');
});

test('房號紀錄狀態：新鮮、過期、已開局、已滿、老客人重連', function () {
  var now = 1000000;
  var rec = { token: 'tok', roomCode: '1234', humans: 2, started: false, ts: now - 1000 };
  eq(MJ.roomRecordStatus(rec, now), 'ok');
  eq(MJ.roomRecordStatus({ token: 'tok', roomCode: '1234', humans: 2, started: false, ts: now - 999999 }, now), 'stale');
  eq(MJ.roomRecordStatus(Object.assign({}, rec, { started: true }), now), 'started');
  eq(MJ.roomRecordStatus(Object.assign({}, rec, { humans: 4 }), now), 'full');
  eq(MJ.roomRecordStatus(Object.assign({}, rec, { started: true }), now, 'tok'), 'ok', '自己上次加入的房間可重連');
  eq(MJ.roomRecordStatus(null, now), 'missing');
});

test('房號加入判定：已開局/已滿擋新客人，觀戰不受限、只擋觀戰上限', function () {
  eq(MJ.codeJoinStatus({ started: true }), 'started');
  eq(MJ.codeJoinStatus({ humans: 4 }), 'full');
  eq(MJ.codeJoinStatus({ started: true, spectator: true }), 'ok');
  eq(MJ.codeJoinStatus({ spectator: true, spectators: MJ.MAX_SPECTATORS }), 'spectator-full');
  eq(MJ.codeJoinStatus({ started: true, alreadySeated: true }), 'ok');
});

test('大廳房間：廣告過期消失、等待中排前面、加入動作判定', function () {
  var now = 50000;
  var rooms = [
    { roomId: 'a', hostClientId: 'h1', name: '媽媽的房間', humans: 2, status: 'playing', ts: now - 1000 },
    { roomId: 'b', hostClientId: 'h2', name: '爸爸的房間', humans: 2, status: 'waiting', ts: now - 3000 },
    { roomId: 'c', hostClientId: 'h3', name: '舊房間', humans: 1, status: 'waiting', ts: now - 99999 }
  ];
  var list = MJ.sortHallRooms(rooms, now);
  eq(list.length, 2, '過期廣告移除');
  eq(list[0].roomId, 'b', '等待中的房間排前面');
  eq(MJ.hallRoomJoinAction({ roomId: 'x', hostClientId: 'me', name: 'x' }, 'me'), 'mine');
  eq(MJ.hallRoomJoinAction({ roomId: 'x', hostClientId: 'h', name: 'x', humans: 2, status: 'waiting' }, 'me'), 'join');
  eq(MJ.hallRoomJoinAction({ roomId: 'x', hostClientId: 'h', name: 'x', humans: 4, status: 'waiting' }, 'me'), 'spectate');
  eq(MJ.hallRoomJoinAction({ roomId: 'x', hostClientId: 'h', name: 'x', humans: 2, status: 'playing' }, 'me'), 'takeover');
  eq(MJ.hallRoomJoinAction(null, 'me'), 'none');
});

test('排行榜：同名合併、依輸贏排序、場次累加', function () {
  var lb = MJ.normalizeLeaderboard([
    { name: '媽媽', net: 100, hu: 2, matches: 1 },
    { name: '爸爸', net: -100, hu: 0, matches: 1 },
    { name: '媽媽', net: 50, hu: 1, matches: 1 },
    { name: '  ', net: 999, hu: 9, matches: 9 }
  ]);
  eq(lb.length, 2);
  eq(lb[0], { name: '媽媽', net: 150, hu: 3, matches: 2 });
  eq(lb[1], { name: '爸爸', net: -100, hu: 0, matches: 1 });
  var next = MJ.leaderboardApply(lb, [{ name: '媽媽', net: -50, hu: 0 }, { name: '弟弟', net: 80, hu: 1 }]);
  eq(next[0], { name: '媽媽', net: 100, hu: 3, matches: 3 });
  eq(next[1], { name: '弟弟', net: 80, hu: 1, matches: 1 });
  eq(next[2], { name: '爸爸', net: -100, hu: 0, matches: 1 });
});

test('播報：只喊牌名 vs 名字＋動作；塞車時縮成一句', function () {
  var tileStyle = MJ.announceParts('tile', '媽媽', '打', '三萬');
  eq(tileStyle.length, 1);
  eq(tileStyle[0].text, '三萬');
  var nameStyle = MJ.announceParts('name', '媽媽', '打', '三萬');
  eq(nameStyle.length, 2);
  eq(nameStyle[0].text, '媽媽');
  eq(nameStyle[1].text, '打三萬');
  assert(nameStyle[1].delayBeforeMs > 0, '名字與喊牌中間有停頓');
  var item = { kind: 'tile', action: '打', parts: nameStyle, queuedAt: 0 };
  var jam = MJ.announceForPlay(item, [{ kind: 'tile' }], 100);
  assert(jam.shortened && jam.parts.length === 1 && jam.parts[0].text === '媽媽三萬', '塞車縮短成「媽媽三萬」');
  var normal = MJ.announceForPlay(item, [], 100);
  assert(!normal.shortened, '不塞車照原本兩段唸');
});

test('語音模式與品質：預設平衡 120ms、速度 60ms、音質 null', function () {
  eq(MJ.normalizeVoiceQuality('speed'), 'speed');
  eq(MJ.normalizeVoiceQuality('亂填'), 'balance');
  eq(MJ.voiceBufferMs('speed'), 60);
  eq(MJ.voiceBufferMs('balance'), 120);
  eq(MJ.voiceBufferMs('quality'), null);
  eq(MJ.voiceStatusLabel({ connectionState: 'connected' }), '已連通');
  eq(MJ.voiceStatusLabel({ connectionState: 'connected', audioBlocked: true }), '已連通，聲音被擋，請點開啟聲音');
  eq(MJ.voiceStatusLabel({ connectionState: 'failed' }), '重新連線中');
  eq(MJ.voiceStatusLabel({ gaveUp: true }), '連不上，請檢查網路');
});

test('手牌排列：四類順序、拖拉、交換', function () {
  eq(MJ.normalizeHandSortOrder('2,0,1,3'), [2, 0, 1, 3]);
  eq(MJ.normalizeHandSortOrder('亂填'), [0, 1, 2, 3]);
  eq(MJ.moveHandSortGroup([0, 1, 2, 3], 0, 2), [1, 2, 0, 3]);
  eq(MJ.swapHandSortGroup([0, 1, 2, 3], 1, 1), [0, 2, 1, 3]);
  eq(MJ.swapHandSortGroup([0, 1, 2, 3], 0, -1), [0, 1, 2, 3]);
  eq(MJ.sortTilesByHandOrder([27, 9, 0, 18], [3, 2, 1, 0]), [27, 18, 9, 0]);
});

/* ============================================================
   麻將引擎：Game 對局流程
   ============================================================ */
section('麻將引擎：對局流程');

test('發牌：每家 16 張＋莊家 17 張、花牌補完、牌數守恆 144', function () {
  var g = newGame({ seed: 11 });
  g.startHand();
  eq(g.players.map(function (p) { return p.hand.length; }), [17, 16, 16, 16]);
  g.players.forEach(function (p) {
    p.hand.forEach(function (t) { assert(!MJ.isFlower(t), '手牌不該有花牌'); });
  });
  eq(g.tileConservation(), 144, '牌數守恆');
  eq(g.wallReserve(), MJ.WALL_RESERVE, '保留 16 張');
  eq(g.drawableRemaining(), g.wall.length - 16, '可摸張數＝牌牆－16');
  eq(g.phase, 'discard');
  eq(g.current, 0);
});

test('viewFor：看得到自己手牌、別人只有張數、帶出電腦難度、暗槓遮蔽', function () {
  var g = newGame({ seed: 12, aiLevel: 'hard' });
  g.startHand();
  g.players[1].melds.push({ type: 'ankong', tiles: [0, 0, 0, 0], from: 1, claimed: null });
  var v0 = g.viewFor(0);
  eq(v0.aiLevel, 'hard');
  eq(v0.myHand.length, g.players[0].hand.length);
  eq(v0.players[1].handCount, g.players[1].hand.length);
  assert(v0.players[1].hand === undefined, '別人的手牌不傳');
  eq(v0.players[1].melds[0].tiles, [null, null, null, null], '別人暗槓牌面遮蔽');
  eq(v0.players[1].melds[0].hidden, true);
  eq(g.viewFor(1).players[1].melds[0].tiles, [0, 0, 0, 0], '自己看得到自己的暗槓');
});

test('吃碰槓胡優先權：碰在等胡時不先結案，胡一按就胡', function () {
  var g = newGame({ seed: 2 });
  g.players[0].hand = [9, 0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 16];
  g.players[1].hand = [9, 9, 10, 11, 13, 13, 0, 1, 2, 3, 4, 5, 6, 7, 8, 18];
  g.players[2].hand = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15, 15];
  g.players[3].hand = [20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 18, 18, 18];
  g.wall = new Array(60).fill(0).map(function (_, i) { return i % 34; });
  g.phase = 'discard'; g.current = 0;
  assert(g.discard(0, 9), '打 1 筒');
  eq(g.phase, 'claim');
  assert(g.claimOptions[1].pong && g.claimOptions[1].chi, '下家可以碰也可以吃');
  assert(g.claimOptions[2].hu, '對家可以胡');
  assert(g.respondClaim(1, { kind: 'pong' }), '下家先按碰');
  eq(g.phase, 'claim', '還有人在等胡，不能先結案');
  eq(g.players[1].melds.length, 0, '碰還沒成立');
  assert(g.respondClaim(2, { kind: 'hu' }), '對家按胡');
  eq(g.phase, 'over');
  eq(g.settlement.type, 'win');
  eq(g.settlement.winner, 2);
  eq(g.settlement.discarder, 0);
  eq(g.settlement.totalTai, 4, '莊家1＋門清1＋平胡2');
  eq(g.settlement.amount, 130, '底 50＋一台 20×4');
  eq(g.settlement.payments, [-130, 0, 130, 0]);
  eq(g.players.map(function (p) { return p.score; }), [870, 1000, 1130, 1000]);
  assert(g.settlement.payments.reduce(function (a, b) { return a + b; }, 0) === 0, '結算金額加總為 0');
});

test('吃碰槓胡優先權：碰贏吃（吃先按也要等碰）', function () {
  var g = newGame({ seed: 3 });
  g.players[0].hand = [9, 0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 16];
  g.players[1].hand = [10, 11, 13, 13, 0, 1, 2, 3, 4, 5, 6, 7, 8, 18, 18, 18]; // 只能吃
  g.players[2].hand = [9, 9, 13, 13, 0, 1, 2, 3, 4, 5, 6, 7, 8, 19, 19, 19]; // 可以碰
  g.players[3].hand = [20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 18, 18, 18];
  g.wall = new Array(60).fill(0).map(function (_, i) { return i % 34; });
  g.phase = 'discard'; g.current = 0;
  assert(g.discard(0, 9), '打 1 筒');
  assert(g.claimOptions[1].chi && g.claimOptions[2].pong, '下家可吃、對家可碰');
  assert(g.respondClaim(1, { kind: 'chi', chiTiles: [10, 11] }), '下家先按吃');
  eq(g.phase, 'claim', '等對家決定碰不碰');
  eq(g.players[1].melds.length, 0, '吃還沒成立');
  assert(g.respondClaim(2, { kind: 'pong' }), '對家按碰');
  eq(g.players[2].melds.length, 1);
  eq(g.players[2].melds[0].type, 'pong');
  eq(g.players[1].melds.length, 0, '吃被碰蓋掉');
  eq(g.current, 2);
  eq(g.phase, 'discard');
});

function kongGame(seat, hand, from) { // from 打 1 筒，seat 手上有三張 1 筒
  var g = newGame({ seed: 4 }), junk = [20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 18, 19];
  g.players.forEach(function (p) { p.hand = junk.slice(); });
  g.players[from].hand = [9, 0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 16];
  g.players[seat].hand = hand.slice();
  g.wall = new Array(60).fill(0).map(function (_, k) { return k % 34; });
  g.phase = 'discard'; g.current = from;
  assert(g.discard(from, 9), '打 1 筒');
  return g;
}
var KONG_LOOSE = [9, 9, 9, 13, 16, 0, 1, 2, 3, 4, 5, 7, 20, 24, 27, 29]; // 還沒聽牌
var KONG_TING = [9, 9, 9, 13, 13, 0, 1, 2, 3, 4, 5, 6, 7, 8, 18, 18];    // 已經聽牌
test('槓：手上有三張可槓（對家打的），槓完補一張牌', function () {
  var g = kongGame(2, KONG_LOOSE, 0);
  assert(g.claimOptions[2].kong && g.claimOptions[2].pong, '對家可槓可碰');
  var handBefore = g.players[2].hand.length;
  assert(g.respondClaim(2, { kind: 'kong' }), '按槓');
  eq(g.players[2].melds.length, 1);
  eq(g.players[2].melds[0].type, 'kong');
  eq(g.players[2].melds[0].tiles.length, 4);
  eq(g.players[2].hand.length, handBefore - 3 + 1, '槓掉三張再補一張');
  eq(g.current, 2);
  eq(g.phase, 'discard');
});
test('槓：不能槓上家打的牌，但可以碰；下家打的可以槓', function () {
  [0, 1, 2, 3].forEach(function (from) {
    var g = kongGame((from + 1) % 4, KONG_LOOSE, from), o = g.claimOptions[(from + 1) % 4];
    eq(!!o.kong, false, '上家的牌不能槓'); eq(!!o.pong, true, '可以碰');
    eq(g.respondClaim((from + 1) % 4, { kind: 'kong' }), false, '硬送槓也不收');
    eq(!!kongGame((from + 3) % 4, KONG_LOOSE, from).claimOptions[(from + 3) % 4].kong, true, '下家打的可以槓');
  });
});
test('槓：聽牌後不能槓別人打的牌，自己摸到的可以暗槓、加槓', function () {
  var g = kongGame(2, KONG_TING, 0);
  eq(!!g.claimOptions[2].kong, false); eq(!!g.claimOptions[2].pong, true);
  var h = newGame({ seed: 4 }), p = h.players[0];
  h.wall = new Array(60).fill(1); h.phase = 'discard'; h.current = 0;
  p.melds = []; p.hand = KONG_TING.concat([9]); h.drawnTile = 9;
  eq(h.selfOptions(0).ankong, [9], '摸到第四張可以暗槓');
  p.melds = [{ type: 'pong', tiles: [9, 9, 9], from: 1, claimed: 9 }]; p.hand = KONG_TING.slice(3).concat([9]);
  eq(h.selfOptions(0).addkong, [0], '碰過的摸到第四張可以加槓');
});

test('自動摸牌：吃碰後能胡的牌一樣多或更多張就停下來問', function () {
  var src = require('fs').readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8').replace(/\r\n/g, '\n');
  var from = src.indexOf('  function tingSeenCounts'), to = src.indexOf('  function tingWaitsHTML');
  assert(from > 0 && to > from, '找得到程式');
  function ask(hand, tile, options, discards) {
    var ctx = { MJ: MJ, state: { mySeat: 0, peek: {}, autoDraw: true } };
    require('vm').runInNewContext(src.slice(from, to) + '\nthis.run = claimKeepsTing;', ctx);
    var blank = function (d) { return { melds: [], discards: d }; };
    var v = { phase: 'claim', claimTile: tile, claimOptions: options, myHand: hand,
      players: [blank([]), blank([tile].concat(discards || [])), blank([]), blank([])] };
    v.players[0].melds = [0, 1, 2].map(function (t) { return { type: 'pong', tiles: [t, t, t] }; });
    return ctx.run(v);
  }
  var HAND = [21, 22, 23, 23, 25, 32, 32]; // 發發 45668 條，聽 7 條
  eq(ask(HAND, 32, { pong: true }), true, '碰發打 8 條改聽 3、6 條');
  eq(ask(HAND, 32, { pong: true }, [20, 20, 20, 23, 23]), false, '3、6 條快打光了，變少就不問');
  eq(ask(HAND, 32, { pong: true }, [20, 20]), true, '7 條剩 4 張、3、6 條也剩 4 張，一樣多要問');
  eq(ask(HAND, 32, { pong: true }, [20, 20, 20]), false, '只剩 3 張，少一張就不問');
  eq(ask(HAND, 23, { pong: true }), true, '碰 6 條打 8 條也是聽 3、6 條');
  eq(ask([21, 22, 9, 10, 11, 32, 32], 32, { pong: true }), false, '本來聽 3、6 條，碰發後只能單吊，變少不問');
});

test('流局：結算 type draw、沒有輸贏、phase over', function () {
  var g = newGame({ seed: 5 });
  g.startHand();
  g.finishDraw();
  eq(g.settlement.type, 'draw');
  eq(g.settlement.payments, [0, 0, 0, 0]);
  eq(g.phase, 'over');
  eq(g.players.map(function (p) { return p.score; }), [1000, 1000, 1000, 1000]);
});

test('換局：莊家胡連莊＋1、閒家胡換莊、繞回起始莊打完一圈 matchOver', function () {
  var g = newGame({ seed: 6, roundsTotal: 1 });
  g.startHand();
  g.settlement = { type: 'win', winner: g.dealer };
  eq(g.nextHand(), 'next');
  eq(g.dealer, 0, '莊家胡繼續做莊');
  eq(g.dealerStreak, 1, '連莊數 +1');
  g.settlement = { type: 'win', winner: (g.dealer + 1) % 4 };
  eq(g.nextHand(), 'next');
  eq(g.dealer, 1, '閒家胡換下一家做莊');
  eq(g.dealerStreak, 0, '連莊數歸零');
  g.dealer = 3;
  g.settlement = { type: 'win', winner: 0 };
  eq(g.nextHand(), 'matchOver', '繞回起始莊且圈數打滿');
  eq(g.phase, 'matchOver');
  eq(g.prevailingWind, 1);
});

test('整手打完：三家 AI 自動打牌到結束（0 卡住）', function () {
  ['easy', 'normal', 'hard'].forEach(function (level) {
    var g = newGame({ seed: 21, aiLevel: level, roundsTotal: 4 });
    g.startHand();
    var guard = 0;
    while (g.phase !== 'over' && guard++ < 3000) {
      if (g.phase === 'discard') {
        var s = g.current;
        var tile = MJ.aiChooseDiscard(g, s, level);
        assert(g.players[s].hand.indexOf(tile) >= 0, level + '：AI 打出的牌要在手上');
        assert(g.discard(s, tile), '打牌成功');
      } else if (g.phase === 'claim' || g.phase === 'robkong') {
        var seats = Object.keys(g.claimOptions).map(Number).filter(function (x) { return !g.claimResponses[x]; });
        if (!seats.length) break;
        seats.forEach(function (x) {
          var act = MJ.aiClaimResponse(g, x, level);
          g.respondClaim(x, act && act.kind ? act : { kind: 'pass' });
        });
      } else break;
    }
    eq(g.phase, 'over', level + ' 難度要打完');
    assert(guard < 3000, level + ' 不可卡住');
    eq(g.tileConservation(), 144, level + ' 牌數守恆');
    assert(g.settlement && (g.settlement.type === 'win' || g.settlement.type === 'draw'), '要有結算');
  });
});

/* ============================================================
   麻將引擎：電腦難度
   ============================================================ */
section('麻將引擎：單人提示');
function hintGame(hand, seed) {
  var g = newGame({ seed: seed || 5, aiLevel: 'hard' });
  g.startHand();
  g.players.forEach(function (p) { p.melds = []; p.discards = []; p.flowers = []; });
  g.players[0].hand = hand.slice(); g.current = 0; g.phase = 'discard'; g.drawnTile = hand[hand.length - 1];
  return g;
}
test('提示：孤張字牌先打、聽牌時打對張、能胡時說可以胡', function () {
  // 一二三萬 四五六萬 七八九萬 一二三筒 五六筒 九九條 ＋ 北：打北聽四、七筒
  var h = MJ.discardHint(hintGame([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 14, 26, 26, 30]).viewFor(0));
  eq(h.tile, 30); eq(h.facts.sh, 0); eq(h.facts.gets, [12, 15]); eq(h.facts.count, 8);
  assert(h.why.indexOf('單張字牌') === 0, h.why);
  var w = MJ.discardHint(hintGame([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 14, 26, 26, 12]).viewFor(0));
  eq(w, { hu: true });
});
test('提示：桌上打掉的牌會從剩幾張扣掉，對手門前同花色會提醒', function () {
  var g = hintGame([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 14, 26, 26, 30]);
  g.players[2].discards = [12, 12, 30];
  g.players[1].melds = [{ type: 'pong', tiles: [18, 18, 18], from: 0, claimed: 18 }, { type: 'pong', tiles: [22, 22, 22], from: 2, claimed: 22 }];
  var h = MJ.discardHint(g.viewFor(0));
  eq(h.facts.count, 6); eq(h.facts.by, ['對家']); eq(h.facts.level, 0);
  assert(/^下家/.test(h.warn) && h.warn.indexOf('條子小心打') > 0, h.warn);
});
test('提示：不看別人的牌、不動牌局、不影響電腦打法、不是自己的回合不給', function () {
  for (var seed = 1; seed <= 8; seed++) {
    var g = newGame({ seed: seed, aiLevel: 'hard' }), left = 0; g.startHand();
    var rng = g.rng; g.rng = function () { left++; return rng(); };
    var before = JSON.stringify(g), one = JSON.stringify(MJ.discardHint(g.viewFor(g.current)));
    eq(JSON.stringify(g), before); eq(left, 0);
    g.players.forEach(function (p, i) { if (i !== g.current) p.hand = p.hand.map(function () { return 0; }); });
    g.wall.reverse();
    eq(JSON.stringify(MJ.discardHint(g.viewFor(g.current))), one);
    eq(MJ.discardHint(g.viewFor((g.current + 1) % 4)), null);
  }
});

section('麻將引擎：電腦難度');

test('難度名稱與正規化：預設普通、亂填也回普通', function () {
  eq(MJ.normalizeAiLevel('easy'), 'easy');
  eq(MJ.normalizeAiLevel('hard'), 'hard');
  eq(MJ.normalizeAiLevel('普通'), 'normal');
  eq(MJ.normalizeAiLevel(undefined), 'normal');
  eq(MJ.aiLevelLabel('easy'), '簡單');
  eq(MJ.aiLevelLabel('normal'), '普通');
  eq(MJ.aiLevelLabel('hard'), '厲害');
  eq(MJ.aiLevelLabel('亂填'), '普通');
  var g = newGame({ aiLevel: '亂填' });
  eq(g.aiLevel, 'normal');
});

test('AI 決策：三種難度都出合法牌、合法回應', function () {
  ['easy', 'normal', 'hard'].forEach(function (level) {
    var g = newGame({ seed: 31, aiLevel: level });
    g.startHand();
    var seat = g.current;
    var tile = MJ.aiChooseDiscard(g, seat, level);
    assert(g.players[seat].hand.indexOf(tile) >= 0, level + '：打出的牌在手上');
    var act = MJ.aiClaimResponse(g, seat, level);
    assert(!act || ['hu', 'pong', 'kong', 'chi', 'pass'].indexOf(act.kind) >= 0, level + '：回應種類合法');
  });
});

/* ============================================================
   大老二引擎
   ============================================================ */
section('大老二引擎：牌型與比較');

test('牌面：♣3 是 0、2（rank 15）最大、發牌每家 13 張', function () {
  eq(B2.cardId(3, 0), B2.CLUB3);
  eq(B2.rankOf(51), 15);
  eq(B2.suitOf(51), 3);
  eq(B2.cardName(0), '♣3');
  eq(B2.cardName(51), '♠2');
  eq(B2.buildDeck(seeded(5)).length, 52);
  var hands = B2.deal(seeded(6));
  eq(hands.map(function (h) { return h.length; }), [13, 13, 13, 13]);
  var all = [].concat.apply([], hands).sort(function (a, b) { return a - b; });
  eq(all.length, 52);
  eq(all[0], 0); eq(all[51], 51);
});

test('牌型判斷：單張、對子、順子、葫蘆、鐵支、同花順、不是牌型回 null', function () {
  var c = B2.cardId;
  eq(B2.classify([c(3, 0)]).type, 'single');
  eq(B2.classify([c(5, 0), c(5, 2)]).type, 'pair');
  eq(B2.classify([c(5, 0), c(6, 0)]), null, '不同點數不是對子');
  eq(B2.classify([c(3, 0), c(4, 0), c(5, 1), c(6, 2), c(7, 3)]).type, 'straight');
  eq(B2.classify([c(3, 0), c(5, 0), c(7, 0), c(9, 0), c(11, 0)]), null, '沒有同花規則');
  eq(B2.classify([c(5, 0), c(5, 1), c(5, 2), c(8, 0), c(8, 1)]).type, 'fullhouse');
  eq(B2.classify([c(7, 0), c(7, 1), c(7, 2), c(7, 3), c(3, 0)]).type, 'four');
  eq(B2.classify([c(3, 0), c(4, 0), c(5, 0), c(6, 0), c(7, 0)]).type, 'straightflush');
  eq(B2.classify([c(3, 0), c(4, 0), c(6, 1), c(8, 2), c(9, 3)]), null, '不是五張牌型');
  eq(B2.classify([c(3, 0), c(3, 1), c(3, 2)]).type, 'trip');
  eq(B2.classify([c(3, 0), c(3, 1), c(4, 2)]), null, '三張不同點數不是牌型');
});

test('順子大小：A2345 最小、23456 最大、10JQKA 次大', function () {
  var c = B2.cardId;
  var a2345 = B2.classify([c(14, 0), c(15, 0), c(3, 1), c(4, 1), c(5, 1)]);
  var s34567 = B2.classify([c(3, 0), c(4, 0), c(5, 2), c(6, 2), c(7, 2)]);
  var s10jqka = B2.classify([c(10, 0), c(11, 0), c(12, 1), c(13, 1), c(14, 1)]);
  var s23456 = B2.classify([c(15, 0), c(3, 1), c(4, 1), c(5, 1), c(6, 1)]);
  assert(B2.beats(s34567, a2345), '34567 大過 A2345');
  assert(B2.beats(s10jqka, s34567), '10JQKA 大過 34567');
  assert(B2.beats(s23456, s10jqka), '23456 大過 10JQKA');
  assert(!B2.beats(a2345, s34567), 'A2345 壓不過 34567');
  assert(B2.classify([c(11, 0), c(12, 1), c(13, 2), c(14, 3), c(15, 0)]) === null, 'JQKA2 不是順子');
});

test('同順比花色：看最後一張花色，23456 看老二花色', function () {
  var c = B2.cardId;
  var low = B2.classify([c(3, 0), c(4, 0), c(5, 2), c(6, 1), c(7, 0)]); // 34567 最後 7♣
  var high = B2.classify([c(3, 1), c(4, 1), c(5, 1), c(6, 2), c(7, 3)]); // 34567 最後 7♠
  assert(B2.beats(high, low), '7♠ 大過 7♣');
  var low2 = B2.classify([c(15, 0), c(3, 0), c(4, 2), c(5, 0), c(6, 1)]); // 23456 老二 ♣2
  var high2 = B2.classify([c(15, 3), c(3, 1), c(4, 2), c(5, 1), c(6, 1)]); // 23456 老二 ♠2
  assert(B2.beats(high2, low2), '23456 比老二花色，♠2 大過 ♣2');
});

test('五張牌型：順子只壓順子、葫蘆只壓葫蘆，鐵支和同花順都能壓', function () {
  var c = B2.cardId;
  var straight = B2.classify([c(3, 0), c(4, 0), c(5, 1), c(6, 2), c(7, 3)]);
  var fullhouse = B2.classify([c(5, 0), c(5, 1), c(5, 2), c(8, 0), c(8, 1)]);
  var four = B2.classify([c(7, 0), c(7, 1), c(7, 2), c(7, 3), c(3, 0)]);
  var straightflush = B2.classify([c(3, 0), c(4, 0), c(5, 0), c(6, 0), c(7, 0)]);
  assert(!B2.beats(fullhouse, straight), '葫蘆不能壓順子');
  assert(B2.beats(B2.classify([c(4, 0), c(5, 0), c(6, 1), c(7, 2), c(8, 3)]), straight), '大順子壓小順子');
  assert(B2.beats(B2.classify([c(6, 0), c(6, 1), c(6, 2), c(3, 0), c(3, 1)]), fullhouse), '大葫蘆壓小葫蘆');
  assert(!B2.beats(fullhouse, B2.classify([c(6, 0), c(6, 1), c(6, 2), c(3, 0), c(3, 1)])), '小葫蘆壓不過');
  assert(B2.beats(four, straight) && B2.beats(straightflush, straight) && B2.beats(straightflush, fullhouse));
  var why = B2.validateSelection(fullhouse.cards, fullhouse.cards, straight, false, '');
  assert(!why.ok && /順子只能用更大的順子/.test(why.reason), '要說明原因');
  var junk = [c(3, 1), c(10, 1), c(10, 3)];
  [straight, fullhouse, four].forEach(function (cur) {
    var bad = B2.validateSelection(junk, junk, cur, false, '妹妹');
    assert(!bad.ok && /5 張/.test(bad.reason), '選錯張數又不成牌型，要說原因、不能當掉');
  });
  eq(B2.legalPlays(fullhouse.cards, straight, false).length, 0, '提示和電腦也不會拿葫蘆壓順子');
  assert(B2.beats(four, fullhouse), '鐵支大過葫蘆');
  assert(B2.beats(straightflush, four), '同花順大過鐵支');
  assert(!B2.beats(straight, fullhouse), '順子壓不過葫蘆');
});

section('大老二引擎：出牌與結算');

test('三條只有最後一手能出；一般大老二、白癡大老二都一樣', function () {
  var c = B2.cardId, trip = [c(7, 0), c(7, 1), c(7, 2)];
  ['normal', 'idiot'].forEach(function (variant) {
    var g = B2.createGame([trip.slice(), [c(3, 0)], [c(4, 0)], [c(5, 0)]], { variant: variant });
    g.turn = 0; g.firstPlay = false;
    eq(B2.aiChoose(g.hands[0], null, false, {}).type, 'trip', '電腦會用三條出完');
    eq(B2.hintOptions(g.hands[0], null, false)[0].type, 'trip', '提示先建議三條');
    var r = B2.applyPlay(g, 0, trip);
    assert(r.ok && r.finished && r.winner === 0, '最後三張同點數可以出完');
  });
  var four = trip.concat([c(9, 0)]);
  var early = B2.validateSelection(four, trip, null, false, null);
  assert(!early.ok && /最後一手/.test(early.reason), '還有別的牌不能出三條');
  assert(!B2.legalPlays(four, null, false).some(function (p) { return p.type === 'trip'; }));
  assert(!B2.validateSelection(trip, trip, B2.classify([c(3, 0)]), false, '').ok, '三條不能壓單張');
  assert(!B2.validateSelection(trip, trip, B2.classify([c(3, 0), c(3, 1)]), false, '').ok, '三條不能壓對子');
});

test('接成三條：只有白癡大老二、而且要剛好出完', function () {
  var c = B2.cardId, one = B2.classify([c(7, 0)]), two = B2.classify([c(7, 0), c(7, 1)]);
  assert(B2.validateConnect([c(7, 1), c(7, 2)], [c(7, 1), c(7, 2)], one).ok, '7 接 77 出完');
  assert(B2.validateConnect([c(7, 2)], [c(7, 2)], two).ok, '77 接 7 出完');
  var no = B2.validateConnect([c(7, 1), c(7, 2), c(9, 0)], [c(7, 1), c(7, 2)], one);
  assert(!no.ok && /最後一手/.test(no.reason), '沒出完不能接成三條');
  var pick = B2.aiChoose([c(7, 1), c(7, 2)], one, false, { canConnect: true });
  assert(pick.connect && pick.type === 'trip', '電腦會接成三條出完');
  var g = B2.createGame([[c(3, 0)], [c(7, 1), c(7, 2)], [c(4, 0)], [c(5, 0)]], { variant: 'normal' });
  g.current = one; g.currentSeat = 0; g.turn = 1;
  assert(!B2.applyPlay(g, 1, [c(7, 1), c(7, 2)], { connect: true }).ok, '一般大老二不能接');
});

test('鐵支、同花順可以壓任何單張和對子（含對 2）；順子、葫蘆不行', function () {
  var c = B2.cardId;
  var four = [c(4, 0), c(4, 1), c(4, 2), c(4, 3), c(9, 0)];
  var sf = [c(5, 1), c(6, 1), c(7, 1), c(8, 1), c(9, 1)];
  var house = [c(5, 0), c(5, 1), c(5, 2), c(8, 0), c(8, 1)];
  var straight = [c(3, 0), c(4, 0), c(5, 1), c(6, 2), c(7, 3)];
  var pair2 = B2.classify([c(15, 2), c(15, 3)]), single2 = B2.classify([c(15, 3)]);
  [pair2, single2].forEach(function (cur) {
    assert(B2.validateSelection(four, four, cur, false, '').ok, '鐵支壓得過');
    assert(B2.validateSelection(sf, sf, cur, false, '').ok, '同花順壓得過');
    assert(!B2.validateSelection(house, house, cur, false, '').ok, '葫蘆不行');
    assert(!B2.validateSelection(straight, straight, cur, false, '').ok, '順子不行');
    eq(B2.hintOptions(four, cur, false).length, 1, '提示找得到鐵支');
  });
  assert(!B2.beats(pair2, B2.classify(four)), '對 2 壓不回鐵支');
  assert(!B2.beats(B2.classify(house), B2.classify(four)), '葫蘆壓不過鐵支');
  assert(B2.beats(B2.classify(sf), B2.classify(four)), '同花順壓得過鐵支');
  var hand = four.concat([c(10, 0), c(11, 1), c(12, 2)]);
  var hints = B2.hintOptions(hand, B2.classify([c(3, 0)]), false);
  eq(hints[0].count, 1, '提示先給單張'); eq(hints[hints.length - 1].type, 'four', '鐵支排最後');
  eq(B2.aiChoose(hand, pair2, false, {}), null, '早盤電腦不亂丟鐵支');
  eq(B2.aiChoose(hand, pair2, false, { oppMinRemaining: 1 }).type, 'four', '有人快出完就用鐵支壓');
});

test('第一手要帶梅花 3；跟牌要同張數且要大過', function () {
  var c = B2.cardId;
  var hand = [c(3, 0), c(4, 0), c(4, 1), c(9, 2), c(9, 3)];
  var noClub = B2.validateSelection(hand, [c(4, 0), c(4, 1)], null, true, null);
  assert(!noClub.ok && /梅花 3/.test(noClub.reason), '第一手沒帶梅花 3 要擋');
  var withClub = B2.validateSelection(hand, [c(3, 0)], null, true, null);
  assert(withClub.ok, '第一手出梅花 3 可以');
  var cur = B2.classify([c(5, 0), c(5, 1)]);
  var wrongCount = B2.validateSelection(hand, [c(3, 0)], cur, false, '下家');
  assert(!wrongCount.ok && /2 張/.test(wrongCount.reason), '張數不同要擋');
  var tooSmall = B2.validateSelection(hand, [c(4, 0), c(4, 1)], cur, false, '下家');
  assert(!tooSmall.ok && /大過/.test(tooSmall.reason), '沒有大過要擋');
  var firstPlays = B2.legalPlays(hand, null, true);
  assert(firstPlays.length > 0 && firstPlays.every(function (p) { return p.cards.indexOf(B2.CLUB3) >= 0; }), '第一手合法出牌都帶梅花 3');
});

test('出牌流程：輪流、三家不要後由出牌者重新領出、領出不能不要', function () {
  var c = B2.cardId;
  var hands = [
    [c(3, 0), c(5, 0), c(7, 1)],
    [c(4, 0), c(6, 1), c(8, 2)],
    [c(9, 0), c(10, 1), c(11, 2)],
    [c(12, 0), c(13, 1), c(14, 2)]
  ];
  var g = B2.createGame(hands);
  eq(g.turn, 0, '有梅花 3 的人先出');
  var lead = B2.applyPlay(g, 0, [c(3, 0)]);
  assert(lead.ok && !lead.finished, '出梅花 3');
  eq(g.turn, 1);
  assert(B2.applyPass(g, 1).ok, '下家不要');
  eq(g.turn, 2);
  assert(B2.applyPass(g, 2).ok, '對家不要');
  assert(B2.applyPass(g, 3).ok, '上家不要');
  eq(g.turn, 0, '三家都不要，回到出牌者');
  eq(g.current, null, '重新領出');
  eq(g.passCount, 0);
  var leadPass = B2.applyPass(g, 0);
  assert(!leadPass.ok && /領出不能過/.test(leadPass.reason), '領出不能不要');
  assert(!B2.applyPlay(g, 1, [c(4, 0)]).ok, '還沒輪到不能出');
  assert(B2.applyPlay(g, 0, [c(5, 0)]).ok, '領出第二張');
  assert(B2.applyPass(g, 1).ok && B2.applyPass(g, 2).ok && B2.applyPass(g, 3).ok, '三家都不要');
  eq(g.turn, 0);
  var done = B2.applyPlay(g, 0, [c(7, 1)]);
  assert(done.ok && done.finished && done.winner === 0, '手牌出完立刻結束');
  assert(!B2.applyPlay(g, 1, [c(4, 0)]).ok, '結束後不能再出');
});

function b2low(n, suit) { // n 張：從 4 開始連號，同一花色
  var out = []; for (var i = 0; i < n; i++) out.push(B2.cardId(4 + i, suit || 0)); return out;
}
test('大老二結算：剩最多張的是大頭，張數一樣比最大張點數，再一樣比花色', function () {
  var c = B2.cardId, r = B2.settle([[], b2low(1), b2low(2), b2low(3)], 0);
  eq([r.bySeat[3].tier, r.bySeat[2].tier, r.bySeat[1].tier], ['大頭', '中頭', '小頭']);
  eq([r.bySeat[3].pay, r.bySeat[2].pay, r.bySeat[1].pay, r.winnerGain], [50, 30, 20, 100]);
  // 張數多的一定是大頭，跟老二無關
  var t = B2.settle([[], [c(15, 3), c(15, 2)], b2low(3), b2low(1)], 0);
  eq(t.bySeat[2].tier, '大頭'); eq(t.bySeat[1].tier, '中頭'); eq(t.bySeat[1].pay, 90, '中頭 30＋兩張老二各 30');
  // 同張數：比點數 K > Q；再比花色 ♠ > ♥ > ♦
  var p = B2.settle([[], [c(4, 3), c(12, 3)], [c(4, 0), c(13, 0)], [c(5, 0), c(6, 0)]], 0);
  eq([p.bySeat[2].tier, p.bySeat[1].tier, p.bySeat[3].tier], ['大頭', '中頭', '小頭']);
  var q = B2.settle([[], [c(13, 1)], [c(13, 3)], [c(13, 2)]], 0);
  eq([q.bySeat[2].tier, q.bySeat[3].tier, q.bySeat[1].tier], ['大頭', '中頭', '小頭']);
  eq(q.bySeat[1].tie, true); eq(r.bySeat[1].tie, false);
  var lb = MJ.lbBig2Points(0, q.losers); // 排行榜跟著同一個名次
  eq(lb.points, [15, 5, -10, 0]); eq(lb.ranks, [1, 4, 2, 3]);
});
test('大老二加倍：8 張以上、10 張以上、每張老二各一次，每次加自己那一級的金額', function () {
  var c = B2.cardId, ex = function (h) { return B2.scoreHand(h).doubles; };
  eq([7, 8, 9, 10].map(function (n) { return ex(b2low(n)); }), [0, 1, 1, 2]);
  eq(ex([c(15, 0)]), 1); eq(ex([c(15, 0), c(15, 1), c(4, 0)]), 2);
  eq(ex(b2low(9).concat([c(15, 0)])), 3, '10 張＋一張老二');
  // 給主人看的例子：10 張有老二、8 張、3 張
  var r = B2.settle([[], b2low(9).concat([c(15, 0)]), b2low(8, 1), b2low(3, 2)], 0);
  eq([r.bySeat[1].pay, r.bySeat[2].pay, r.bySeat[3].pay, r.winnerGain], [200, 60, 20, 280]);
  var s = B2.settle([[], [c(15, 0)], b2low(3), b2low(2)], 0);
  eq([s.bySeat[1].tier, s.bySeat[1].pay], ['小頭', 40], '小頭一張老二 20＋20');
  // 房主改金額：加的錢跟著變
  var a = B2.settle([[], b2low(8), b2low(2), b2low(1)], 0, [100, 60, 30]);
  eq([a.bySeat[1].pay, a.bySeat[2].pay, a.bySeat[3].pay], [200, 60, 30]);
  eq(B2.sanitizeAmounts(null), [50, 30, 20]);
  eq(B2.sanitizeAmounts([10, 40, 50]), [10, 10, 10]);
  eq(B2.sanitizeAmounts([5000, 60, -5]), [1000, 60, 0]);
});

test('大老二 AI：沒牌可出回 null、能一次出完就出完、提示選項都合法', function () {
  var c = B2.cardId;
  var cur = B2.classify([c(14, 3)]); // 單張 A♠
  assert(B2.aiChoose([c(4, 0), c(6, 0)], cur, false, {}) === null, '壓不過就回 null');
  var finishing = B2.aiChoose([c(15, 3)], cur, false, {});
  assert(finishing && finishing.cards.length === 1, '只剩一張能出就出完');
  var hand = [c(3, 0), c(4, 0), c(4, 1), c(9, 2), c(9, 3), c(15, 0)];
  var hints = B2.hintOptions(hand, null, false);
  assert(hints.length > 0, '領出有提示');
  hints.forEach(function (h) {
    var v = B2.validateSelection(hand, h.cards, null, false, null);
    assert(v.ok, '提示的牌要合法：' + h.label);
  });
});

test('白癡大老二接牌：不到 5 張就能接，不管哪家出的、中間有人不要也行', function () {
  var c = B2.cardId;
  var mk = function (variant) {
    return B2.createGame([
      [c(3, 0), c(9, 0), c(9, 1)], [c(8, 0), c(8, 1), c(10, 0)],
      [c(4, 0), c(5, 1), c(6, 2), c(7, 3), c(12, 0)], [c(3, 1), c(13, 0), c(13, 1)]
    ], { variant: variant });
  };
  var g = mk('idiot');
  assert(B2.applyPlay(g, 0, [c(3, 0)]).ok);
  assert(B2.applyPass(g, 1).ok, '下家不要');
  var r = B2.applyPlay(g, 2, [c(4, 0), c(5, 1), c(6, 2), c(7, 3)], { connect: true });
  assert(r.ok, '隔一家也能接：' + r.reason);
  eq(g.current.count, 5); eq(g.history[2][0].fromSeat, 0);
  assert(!B2.applyPlay(g, 3, [c(3, 1)], { connect: true }).ok, '滿 5 張不能再接');
  g = mk('idiot');
  B2.applyPlay(g, 0, [c(3, 0)]); B2.applyPass(g, 1); B2.applyPass(g, 2);
  assert(B2.applyPlay(g, 3, [c(3, 1)], { connect: true }).ok, '兩家不要後也能接成一對');
  assert(!B2.connectAllowed(null, -1, 0), '領出沒有牌可以接');
  g = mk('normal');
  B2.applyPlay(g, 0, [c(3, 0)]); B2.applyPass(g, 1);
  assert(!B2.applyPlay(g, 2, [c(4, 0), c(5, 1), c(6, 2), c(7, 3)], { connect: true }).ok, '一般大老二不能接');
});

test('兩種大老二：四家電腦整局打完，牌不會多也不會少', function () {
  for (var n = 0; n < 200; n++) {
    var g = B2.createGame(B2.deal(seeded(900 + n)), { variant: n % 2 ? 'normal' : 'idiot' }), steps = 0;
    while (!g.finished && steps++ < 400) {
      var s = g.turn, left = g.hands.map(function (h) { return h.length; });
      var pick = B2.aiChoose(g.hands[s], g.current, g.firstPlay, {
        oppMinRemaining: Math.min.apply(null, left.filter(function (_, i) { return i !== s; })),
        nextRemaining: left[(s + 1) % 4], canConnect: g.variant === 'idiot' && B2.connectAllowed(g.current, g.currentSeat, s) });
      var r = !pick ? B2.applyPass(g, s) : pick.connect
        ? B2.applyPlay(g, s, pick.connect.added, { connect: true }) : B2.applyPlay(g, s, pick.cards);
      assert(r.ok, r.reason);
    }
    assert(g.finished, '第 ' + n + ' 局沒打完');
    var out = [];
    g.hands.forEach(function (h) { out = out.concat(h); });
    g.history.forEach(function (h) { h.forEach(function (e) { if (!e.pass) out = out.concat(e.cards); }); });
    eq(out.length, 52); eq(new Set(out).size, 52);
  }
});

test('大老二會試打的電腦（兩種都用）：不偷看牌、下家剩 1 張先出最大單張、整局合法', function () {
  var c = B2.cardId, names = function (k) { return k ? k.cards.join() : ''; };
  var mk = function (hands) { var g = B2.createGame(hands, { variant: 'idiot' }); g.turn = 0; g.firstPlay = false; return g; };
  var think = function (g, s, n, seed) { var t = B2.aiThinker(B2.aiObserve(g, s), n, seeded(seed)); while (t.step()); return t.best(); };
  var me = [c(3, 0), c(6, 1), c(9, 2), c(9, 3), c(14, 0)], x = [c(4, 0), c(4, 1), c(13, 2)], y = [c(5, 0), c(12, 1), c(15, 2)], z = [c(7, 0), c(8, 1), c(10, 2)];
  eq(B2.aiObserve(mk([me, x, y, z]), 0), B2.aiObserve(mk([me, z, x, y]), 0), '別家的牌換掉，電腦看到的要一樣');
  eq(names(think(mk([me, x, y, z]), 0, 6, 5)), names(think(mk([me, z, x, y]), 0, 6, 5)), '出的牌也一樣');
  eq(names(think(mk([[c(4, 0), c(9, 1), c(13, 2)], [c(5, 0)], y, z]), 0, 4, 1)), String(c(13, 2)), '下家剩 1 張，先出最大的單張');
  eq(names(B2.aiThinker(B2.aiObserve(mk([[c(9, 1), c(9, 2)], x, y, z]), 0), 4).best()), [c(9, 2), c(9, 1)].join(), '能出完就出完');
  var plain = B2.createGame([[c(3, 1), c(3, 2)], [c(5, 0), c(6, 0)], y, z], { variant: 'normal' }); plain.turn = 0; plain.firstPlay = false; plain.current = B2.classify([c(3, 0)]); plain.currentSeat = 3;
  assert(!(B2.aiThinker(B2.aiObserve(plain, 0), 2).best() || {}).connect, '一般大老二不能接牌');
  for (var n = 0; n < 6; n++) {
    var g = B2.createGame(B2.deal(seeded(70 + n)), { variant: n % 2 ? 'normal' : 'idiot' }), steps = 0;
    while (!g.finished && steps++ < 400) {
      var before = JSON.stringify(g), p = think(g, g.turn, 1, n * 1000 + steps); eq(JSON.stringify(g), before, '想的時候不能動到真的牌局');
      var r = !p ? B2.applyPass(g, g.turn) : p.connect ? B2.applyPlay(g, g.turn, p.connect.added, { connect: true }) : B2.applyPlay(g, g.turn, p.cards); assert(r.ok, r.reason);
    }
    assert(g.finished, '第 ' + n + ' 局沒打完');
  }
});

test('大老二觀戰換位：要休息的先下來、照排隊先後坐電腦的位子、不會把真人擠掉', function () {
  var P = function (id, o) { return Object.assign({ clientId: id, name: id, avatar: 'cat', ai: false, connected: true, money: 0 }, o); };
  var W = function (id, want, o) { return Object.assign({ clientId: id, name: id, avatar: 'cat', connected: true, watch: 0, want: want, money: 0 }, o); };
  var ids = function (r) { return r.seats.map(function (s) { return s ? s.clientId : '-'; }).join(); };
  var ai = function (n) { return P('ai' + n, { ai: true, money: 70 }); };
  var r = B2.rotateSeats([P('A'), ai(1), P('B'), ai(2)], [W('C', 2), W('D', 1), W('E', 0)]);
  eq(ids(r), 'A,D,B,C', '先排的先坐'); eq(r.seats[1].money, 0, '不接電腦的輸贏');
  eq(r.specs.map(function (x) { return x.clientId; }), ['E'], '沒排隊的繼續觀戰');
  r = B2.rotateSeats([P('A'), P('B', { rest: true, money: -30 }), P('C'), P('D')], [W('E', 5), W('F', 6)]);
  eq(ids(r), 'A,E,C,D', '只有休息的那格能坐');
  eq(r.specs.map(function (x) { return x.clientId + x.want; }), ['F6', 'B0'], '第二個繼續排');
  eq(r.specs[1].money, -30, '自己的輸贏留著');
  r = B2.rotateSeats([P('A', { rest: true }), P('B'), P('C'), P('D')], []);
  eq(ids(r), '-,B,C,D', '沒人排隊就空出來給電腦');
  r = B2.rotateSeats([P('A'), P('B'), P('C'), P('D', { connected: false })], [W('E', 1)]);
  eq(ids(r), 'A,B,C,D', '短暫斷線不會被佔位');
  r = B2.rotateSeats([P('A'), P('B', { left: true }), P('C'), P('D', { gone: true, connected: false })], [W('E', 1), W('F', 2), W('G', 3)]);
  eq(ids(r), 'A,E,C,F'); eq(r.specs.map(function (x) { return x.clientId; }), ['G', 'D'], '斷線很久的人留在名單');
  r = B2.rotateSeats([P('A'), ai(1), P('C'), P('D')], [W('E', 1, { connected: false })]);
  eq(ids(r), 'A,ai1,C,D', '排隊的人斷線就先不上場');
});

test('大老二換房主：打牌的人照座位、再來觀戰；離開、斷線、電腦、舊版都不接', function () {
  var S = function (id, o) { return Object.assign({ clientId: id, ai: false, connected: true }, o); };
  var able = { A: 1, B: 1, C: 1, D: 1, E: 1, F: 1 };
  eq(B2.heirOrder([S('A'), S('B', { auto: true }), S('C'), S('D')], [S('E'), S('F', { connected: false })], 'A', able),
    ['B', 'C', 'D', 'E']);
  eq(B2.heirOrder([S('A'), S('B', { left: true }), S('C', { connected: false }), S('ai', { ai: true })], [], 'A', able), []);
  eq(B2.heirOrder([S('A'), S('B'), S('X'), null], [], 'A', able), ['B'], '舊版手機不接');
  eq(B2.heirOrder([S('B'), S('C')], [S('A')], 'A', able), ['B', 'C'], '房主在觀戰也一樣');
});
test('大老二再來一局：只等在線上、自己打、還沒按的真人', function () {
  var S = function (o) { return Object.assign({ ai: false, connected: true }, o); };
  eq(B2.nextWaiting([S(), S({ ready: true }), S({ auto: true }), S({ ai: true })]), [0]);
  eq(B2.nextWaiting([S({ ready: true }), S({ connected: false }), S({ left: true }), null]), []);
  eq(B2.nextWaiting([S(), S(), S(), S({ empty: true })]), [0, 1, 2]);
});
test('大老二三家都不要：上一手留給畫面看，規則照樣是自由領出，下一手出了就清掉', function () {
  var g = B2.createGame(B2.deal(), { variant: 'normal' }), a = g.turn;
  var first = B2.aiChoose(g.hands[a], null, true, { oppMinRemaining: 13 });
  eq(B2.applyPlay(g, a, first.cards).ok, true); eq(!!g.lastTrick, false);
  for (var i = 1; i <= 3; i++) B2.applyPass(g, (a + i) % 4);
  eq(g.turn, a); eq(g.current, null); eq(g.lastTrick.seat, a);
  eq(g.lastTrick.combo.cards.slice().sort(), first.cards.slice().sort());
  eq(B2.applyPlay(g, a, [g.hands[a][0]]).ok, true, '什麼都能領'); eq(g.lastTrick, null);
});
test('麻將離開畫面：電腦代打，回來就換回本人', function () {
  var g = new MJ.Game({ players: [{ name: 'A' }, { name: 'B' }, { name: 'C' }, { name: 'D' }] });
  eq(MJ.isAutoSeat(g, 1), false); g.players[1].away = true;
  eq(MJ.isAutoSeat(g, 1), true); eq(g.players[1].isAI, false);
  g.players[1].away = false; eq(MJ.isAutoSeat(g, 1), false);
});
test('麻將換房主：順序只算上場、連線中、新版手機；對調身分但牌桌座位不動', function () {
  function s(id, o) { return Object.assign({ clientId: id, connected: true, hv: true }, o || {}); }
  eq(MJ.hostHeirs([s('H'), s('B', { connected: false }), s('C', { hv: false }), s('D')], 'H'), ['D']);
  eq(MJ.hostHeirs([s('H'), null, s('C', { left: true }), null], 'H'), []);
  var snap = { game: { x: 1 }, lobbySeats: [s('H'), s('B'), s('C'), null],
    identityOfGameSeat: [2, 0, 3, 1], gameSeatOfIdentity: [1, 3, 0, 2], spectators: [{ watchIdentity: 2 }, { watchIdentity: 1 }] };
  var r = MJ.swapHostIdentity(snap, 'C');
  eq(r.lobbySeats.map(function (x) { return x && x.clientId; }), ['C', 'B', 'H', null]);
  eq(r.identityOfGameSeat, [0, 2, 3, 1]); eq(r.gameSeatOfIdentity, [0, 3, 1, 2]);
  eq(r.oldHostIdentity, 2); eq(r.spectators[0].watchIdentity, 0); eq(r.spectators[1].watchIdentity, 1);
  eq(snap.lobbySeats[0].clientId, 'H', '原備份不能被改');
  eq(MJ.swapHostIdentity(snap, 'Z'), null);
});
test('大老二整桌備份只由房主送、只給換房主用，畫面不會拿來顯示', function () {
  var src = require('fs').readFileSync(path.join(__dirname, '..', 'big2.js'), 'utf8');
  eq(/snap: B2\.mode === 'host' \? roomSnap\(\) : null/.test(src), true);
  eq(src.split('roomSnap()').length - 1, 3, '只有定義、送給客人、離開交接三處');
  eq(/snap\.game\.hands|snap\.game\.history/.test(src), false, '畫面不能讀備份裡的牌');
});

/* ============================================================
   聲音（sound.js）與檔案清單
   ============================================================ */
section('聲音與檔案');

var fs = require('fs'), vm = require('vm');
var ROOT = path.join(__dirname, '..');
function read(f) { return fs.readFileSync(path.join(ROOT, f), 'utf8'); }

test('大老二：輪到誰的提示在牌桌外面，不會蓋到棄牌', function () {
  var html = read('index.html');
  var table = html.slice(html.indexOf('id="b2-table"'), html.indexOf('class="b2-actions"'));
  assert(table.length > 0 && table.indexOf('b2-status') < 0, '提示列不能放回牌桌裡');
  assert(html.indexOf('id="b2-status"') > html.indexOf('id="b2-me-row"'), '提示列在自己頭像旁邊');
});
/* 假的瀏覽器聲音環境：只數有沒有真的排出聲音 */
function loadSound(state) {
  var log = { started: 0, contexts: 0 };
  function param() {
    return { value: 0, setValueAtTime: function (v) { this.value = v; }, linearRampToValueAtTime: function () {},
      exponentialRampToValueAtTime: function () {}, cancelScheduledValues: function () {} };
  }
  function node() {
    return { gain: param(), frequency: param(), threshold: param(), knee: param(), ratio: param(),
      attack: param(), release: param(), connect: function () {}, stop: function () {},
      start: function () { log.started++; } };
  }
  function Ctx() { log.contexts++; this.state = 'running'; this.currentTime = 1; this.sampleRate = 8000; this.destination = {}; }
  Ctx.prototype = { createGain: node, createOscillator: node, createDynamicsCompressor: node, createWaveShaper: node, createBufferSource: node,
    createBuffer: function (c, n) { return { getChannelData: function () { return new Float32Array(n); } }; },
    addEventListener: function () {}, resume: function () { this.state = 'running'; return Promise.resolve(); },
    suspend: function () { this.state = 'suspended'; } };
  var win = { AudioContext: Ctx };
  vm.runInNewContext(read('sound.js'), { window: win, navigator: {}, Promise: Promise,
    document: { hidden: false, getElementById: function () { return null; } },
    localStorage: { setItem: function () {} },
    setInterval: function () { return 1; }, clearInterval: function () {} });
  win.MJSound.init(state, { toast: function () {}, refreshToggles: function () {} });
  return { snd: win.MJSound, log: log };
}

test('每一種音效都排得出聲音；關掉音效就不出聲', function () {
  var src = read('sound.js'), kinds = {};
  (src.match(/kind === '[\w-]+'/g) || []).forEach(function (k) { kinds[k.slice(10, -1)] = 1; });
  ['b2-play-single', 'b2-play-straightflush'].forEach(function (k) { kinds[k] = 1; });
  assert(Object.keys(kinds).length > 15, '音效種類太少');
  var on = loadSound({ musicOn: false, sfxOn: true, voice: {} });
  Object.keys(kinds).forEach(function (k) {
    var before = on.log.started; on.snd.sfx(k);
    assert(on.log.started > before, k + ' 沒有聲音');
  });
  var off = loadSound({ musicOn: false, sfxOn: false, voice: {} });
  off.snd.sfx('click');
  eq(off.log.started, 0);
});

test('阿瓦隆不播音樂、按鈕音效照常，回別的遊戲音樂會恢復', function () {
  var st = { musicOn: true, sfxOn: true, voice: {}, screen: 'avalon' }, a = loadSound(st); a.snd.ensureAudio(); a.snd.startBGM(true); var n = a.log.started; a.snd.startBGM(true); eq(a.log.started, n, '阿瓦隆不能有音樂');
  a.snd.sfx('click'); assert(a.log.started > n, '音效要在'); n = a.log.started; eq(st.musicOn, true, '不能改到原本的設定'); st.screen = 'game'; a.snd.startBGM(true); assert(a.log.started > n, '別的遊戲要有音樂');
});

test('駱駝大賽不播原生音樂（有阿拉伯配樂）、音效照常，回別的遊戲音樂恢復', function () {
  var st = { musicOn: true, sfxOn: true, voice: {}, screen: 'camel' }, a = loadSound(st); a.snd.ensureAudio(); a.snd.startBGM(true); var n = a.log.started; a.snd.startBGM(true); eq(a.log.started, n, '駱駝大賽不能有原生音樂');
  a.snd.sfx('click'); assert(a.log.started > n, '音效要在'); n = a.log.started; eq(st.musicOn, true, '不能改到原本的設定'); st.screen = 'game'; a.snd.startBGM(true); assert(a.log.started > n, '別的遊戲要有音樂');
});

test('瞇牌心跳 J「快版漸強」：節奏固定、越來越大聲、翻牌前結束', function () {
  var beats = loadSound({ musicOn: false, sfxOn: true, voice: {} }).snd.heartbeatSchedule();
  var main = beats.filter(function (b) { return b.accent; });
  eq([beats.length, main.length], [14, 7]);
  for (var i = 1; i < main.length; i++) {
    assert(Math.abs(main[i].at - main[i - 1].at - 0.4) < 1e-9, '節奏要固定 0.4 秒');
    assert(main[i].vol > main[i - 1].vol, '要越來越大聲');
  }
  assert(beats[beats.length - 1].at <= 2.54, '不能拖到翻牌之後');
});

test('背景省電：停音樂並暫停聲音，回來會恢復；語音通話中不暫停', function () {
  var state = { musicOn: true, sfxOn: true, voice: { on: false } };
  var a = loadSound(state); a.snd.ensureAudio();
  assert(a.snd.debug().bgmTimer, '音樂要在播');
  a.snd.pause(); a.snd.suspendIfNoVoice();
  eq([a.snd.debug().bgmTimer, a.snd.debug().watchdog, a.snd.debug().state], [false, false, 'suspended']);
  a.snd.unpause();
  eq([a.snd.debug().watchdog, a.snd.debug().state], [true, 'running']);
  state.voice.on = true;
  a.snd.pause(); a.snd.suspendIfNoVoice();
  eq(a.snd.debug().state, 'running');
});

test('檔案清單：網頁用到的程式與樣式都在、離線清單有列、版號一致', function () {
  var html = read('index.html'), sw = read('sw.js'), ver = read('version.txt').trim(), AV = require('../tools/asset-versions.js');
  eq((sw.match(/VERSION = '([^']+)'/) || [])[1], ver, 'sw.js 版號');
  var re = /(?:src|href)="([\w-]+\.(?:js|css))\?v=([\w-]+)"/g, m, n = 0;
  while ((m = re.exec(html))) {
    n++;
    assert(fs.existsSync(path.join(ROOT, m[1])), m[1] + ' 不存在');
    eq(m[2], AV.ASSETS.indexOf(m[1]) >= 0 ? AV.code(m[1]) : ver, m[1] + ' 版號（換過圖要跑 node tools/asset-versions.js）');
    assert(sw.indexOf("'./" + m[1] + "?v=") >= 0, 'sw.js 沒列 ' + m[1]);
  }
  assert(n >= 8, '網頁引用檔案數不對');
  AV.ASSETS.forEach(function (f) {
    var used = 0;
    AV.USERS.forEach(function (u) { (read(u).match(new RegExp(f.replace('.', '\\.') + '\\?v=[\\w-]+', 'g')) || []).forEach(function (x) { used++; eq(x, f + '?v=' + AV.code(f), u + ' 的 ' + f); }); });
    assert(used >= 2, f + ' 網頁和離線清單都要有');
  });
});

test('聽牌測試局：打南風剛好聽四個洞，144 張不多不少，能一路打完', function () {
  var MJ = require('../engine.js');
  for (var n = 0; n < 40; n++) {
    var g = new MJ.Game({ players: [0, 1, 2, 3].map(function (i) { return { name: 'P' + i, isAI: true }; }),
      roundsTotal: 1, startDealer: 0 });
    g.startTingTestHand(0);
    var all = g.wall.slice();
    g.players.forEach(function (p) { all = all.concat(p.hand); });
    var c = {}; all.forEach(function (t) { c[t] = (c[t] || 0) + 1; });
    eq(all.length, 144);
    for (var t = 0; t < 42; t++) eq(c[t], t < 34 ? 4 : 1, '牌 ' + t);
    eq(g.players.map(function (p) { return p.hand.length; }), [17, 16, 16, 16]);
    var h = g.players[0].hand.slice(); h.splice(h.indexOf(28), 1);
    eq(MJ.waitingTiles(h, 0), [18, 21, 23, 24]);
    g.discard(0, 28);
    for (var k = 0; k < 2000 && g.phase !== 'over' && g.phase !== 'matchOver'; k++) MJ.stepAI(g);
    assert(g.phase === 'over' || g.phase === 'matchOver', '沒打完：' + g.phase);
  }
});

/* 畫面高度：取 app.js 裡那一段，在假手機上執行。
   h 是網頁真正可用的高度；zoom 是手機設定的網頁縮放（1.15＝115%） */
function phoneHeight(w, h, zoom, opts) {
  opts = opts || {};
  var src = read('app.js').replace(/\r\n/g, '\n');
  var from = src.indexOf('  var appH = {'), to = src.indexOf('  function syncAppViewportHeight()');
  assert(from > 0 && to > from, '找不到畫面高度程式');
  var out = '', win = { innerWidth: w, innerHeight: h, visualViewport: { height: h, scale: zoom },
    screen: opts.screen || { width: 430, height: 932 },
    matchMedia: function () { return { matches: !!opts.standalone }; } };
  var ctx = { window: win, navigator: { maxTouchPoints: 5, standalone: !!opts.standalone },
    getComputedStyle: function () {
      return { getPropertyValue: function () { return (opts.safeTop || 0) + 'px'; } };
    },
    document: { body: { clientHeight: h },
      documentElement: { style: { setProperty: function (k, v) { out = v; } } } } };
  vm.runInNewContext(src.slice(from, to) + '\nthis.run = applyAppViewportHeight;', ctx);
  return function (list) {
    list.forEach(function (x) {
      win.visualViewport.height = x[0] || x; win.visualViewport.scale = x[1] || zoom; ctx.run();
    });
    return out;
  };
}

test('畫面高度：手機把網頁放大或縮小（85%～150%）都剛好滿版，不能滑也不留白', function () {
  [0.85, 1, 1.15, 1.25, 1.5].forEach(function (z) {
    var h = Math.round(932 / z), l = Math.round(430 / z);
    eq(phoneHeight(l, h, z)([h]), h + 'px', '直向 ' + z);
    eq(phoneHeight(h, l, z)([l]), l + 'px', '橫向 ' + z);
  });
});

test('畫面高度：回報過高、鍵盤、手指縮放、來回跳動都正常', function () {
  eq(phoneHeight(430, 932, 1)([932, 1074, 932, 1074, 932, 932]), '932px', '回報過高');
  eq(phoneHeight(374, 810, 1.15)([810, 932, 810, 932, 810]), '810px', '放大時回報過高');
  eq(phoneHeight(374, 810, 1.15)([810, 520]), '520px', '鍵盤打開要縮');
  eq(phoneHeight(374, 810, 1.15)([810, 520, 810]), '810px', '鍵盤收起要恢復');
  eq(phoneHeight(430, 932, 1)([932, [466, 2]]), '932px', '手指放大不改版面');
  eq(phoneHeight(430, 932, 1)([932, 873, 932, 873, 932, 873, 873]), '932px', '防閃爍仍有效');
});

test('畫面高度：iPhone 主畫面 App 少算狀態列時仍要填滿到底，不留白邊', function () {
  // 網頁可用高度被少算成 873，實際看得到的是 932
  eq(phoneHeight(430, 873, 1)([932]), '932px');
  assert(!/body\s*\{[^}]*position\s*:\s*fixed/.test(read('style.css')), 'body 不能固定，底部會變白');
});

test('畫面高度：主畫面 App 開啟少算狀態列要校正，其他情況不亂動', function () {
  var app = { standalone: true, safeTop: 59 };
  // 15 Pro Max：932 少算 59 → 873，校正回全高；誤差 ±2 內也校正
  eq(phoneHeight(430, 932, 1, app)([873]), '932px', '少算 59 校正');
  eq(phoneHeight(430, 932, 1, app)([874]), '932px', '少算 58 校正');
  eq(phoneHeight(430, 932, 1, app)([870]), '870px', '少算 62 不校正');
  // 瀏海機：844 少算 47 → 797，校正回全高
  eq(phoneHeight(390, 844, 1, { standalone: true, safeTop: 47, screen: { width: 390, height: 844 } })([797]),
    '844px', '少算 47 校正');
  // 正常全高不變；之後量到正確高度也維持全高，不來回跳
  eq(phoneHeight(430, 932, 1, app)([932]), '932px', '正常全高不變');
  eq(phoneHeight(430, 932, 1, app)([873, 932, 873, 932]), '932px', '校正後不閃爍');
  // 鍵盤彈出落差遠大於狀態列，不可補成全高
  eq(phoneHeight(430, 932, 1, app)([932, 600]), '600px', '鍵盤不校正');
  eq(phoneHeight(430, 932, 1, app)([932, 600, 932]), '932px', '鍵盤收起恢復');
  // 橫向不校正（就算數字剛好差一個狀態列）
  eq(phoneHeight(932, 430, 1, app)([371]), '371px', '橫向不校正');
  // 瀏覽器分頁（非主畫面 App）不校正
  eq(phoneHeight(430, 932, 1, { safeTop: 59 })([873]), '873px', '非 standalone 不校正');
  // 115% 網頁縮放：正常不變，少算狀態列（換算後 51）校正回 810
  eq(phoneHeight(374, 810, 1.15, { standalone: true, safeTop: 51 })([810]), '810px', '115% 正常不變');
  eq(phoneHeight(374, 810, 1.15, { standalone: true, safeTop: 51 })([759]), '810px', '115% 少算校正');
  // 延遲重測與底層背景保險要在
  var src = read('app.js');
  ['pageshow', 'visibilitychange', 'recheckAppViewportHeight'].forEach(function (k) {
    assert(src.indexOf(k) >= 0, '缺延遲重測 ' + k);
  });
  assert(/html\{background:/.test(read('style.css')), 'html 底層要塗深色，不露白');
});

test('牌面檔沒載到會自動重新下載，載到就不再重試', function () {
  var src = read('app.js').replace(/\r\n/g, '\n');
  var from = src.indexOf('  var tilesPreload = null;'), to = src.indexOf('  loadTiles(1);');
  assert(from > 0 && to > from, '找不到牌面載入程式');
  var FACES = '.tf0{background-image:url("data:x")}\n.tf1{background-image:url("data:y")}';
  function run(failTimes, ready) {
    var urls = [], css = '', toasts = 0, win = ready ? { TILES_DATA: ['data:x', 'data:y'] } : {}, waits = [];
    var ctx = { window: win, $: function () { return { set textContent(v) { css = v; } }; }, Image: function () {}, toast: function () { toasts++; },
      setTimeout: function (fn) { waits.push(fn); },
      document: { querySelector: function () { return { getAttribute: function () { return 'tiles-data.js?v=9'; } }; },
        createElement: function () { return { remove: function () {} }; },
        head: { appendChild: function (el) {
          urls.push(el.src);
          if (urls.length > failTimes) { win.TILES_DATA = ['data:x', 'data:y']; el.onload(); } else el.onerror();
        } } } };
    vm.runInNewContext(src.slice(from, to) + '\nloadTiles(1);', ctx);
    for (var i = 0; i < 20 && waits.length; i++) waits.shift()();
    return { urls: urls, css: css, toasts: toasts };
  }
  eq(run(0, true), { urls: [], css: FACES, toasts: 0 }, '正常載到');
  var a = run(2, false);
  eq(a.urls, [1, 2, 3].map(function (n) { return 'tiles-data.js?v=9&retry=' + n; }));
  eq([a.css, a.toasts], [FACES, 2]);
  var w = {}; new Function('window', read('tiles-data.js'))(w);
  eq(w.TILES_DATA.length, 42, '42 張小圖'); assert(w.TILES_DATA.every(function (s) { return s.length < 60000; }), '每張都要小');
});

test('新版提示：不貼在螢幕下面擋手牌，會自己消失', function () {
  var html = read('index.html'), from = html.indexOf('function showBanner()'), to = html.indexOf('function showPrompt()');
  assert(from > 0 && to > from, '找不到新版提示');
  var src = html.slice(from, to);
  assert(!/bottom:/.test(src), '不能貼在下面');
  assert(/setTimeout\(function\(\)\{b\.remove\(\);\},4000\)/.test(src), '4 秒後要消失');
});

/* ============================================================
   語音連線圖（voice-map.js）與單一條線的修復判斷
   ============================================================ */
section('語音連線圖');
var VMAP = require('../voice-map.js');
function vp(id, links, over) { // links: { 對方: [st, rx] }
  var o = {}; Object.keys(links || {}).forEach(function (k) { o[k] = { st: links[k][0], rx: links[k][1], cl: '中繼' }; });
  return Object.assign({ id: id, name: id, voiceOn: true, mic: 'ok', links: o }, over || {});
}
var UP = ['connected', 'ok'];
test('連線圖：A 通 B、C，B 和 C 不通，三支手機都指得出是哪一條', function () {
  ['A', 'B', 'C'].forEach(function (who) {
    var P = [vp('A', { B: UP, C: UP }), vp('B', { A: UP, C: ['failed', ''] }), vp('C', { A: UP, B: ['connecting', ''] })];
    P.forEach(function (p) { p.me = p.id === who; });
    var m = VMAP.build(P), bad = m.links.filter(function (l) { return l.state !== 'ok'; });
    eq(bad.length, 1); eq(bad[0].state, 'bad');
    eq([bad[0].a, bad[0].b].sort(), ['B', 'C']);
    var fix = VMAP.listHTML(m).match(/data-voice-fix="(.)"/);
    eq(fix ? fix[1] : '', who === 'A' ? '' : who === 'B' ? 'C' : 'B', '只有當事的兩個人有按鈕');
  });
});
test('連線圖：有接通但沒聲音不能畫綠線；單邊、沒更新、靜音分開說', function () {
  function s(ra, rb, ma, mb) { return VMAP.pairState({ name: 'B', mic: ma === undefined ? 'ok' : ma }, { name: 'C', mic: mb === undefined ? 'ok' : mb },
    { st: 'connected', rx: ra }, { st: 'connected', rx: rb }); }
  eq(s('ok', 'ok').state, 'ok');
  eq(s('none', 'none').state, 'bad');
  eq(s('ok', 'none').text, 'C 收不到 B 的聲音');
  eq(s('blocked', 'ok').kind, 'blocked');
  eq(s('ok', '', 'ok', '').state, 'warn', '舊版沒回報不能當成通');
  eq(s('', 'ok', 'ok', 'muted').state, 'ok', '對方靜音沒資料是正常的');
});
test('連線圖：六個人 15 條線；某人跟大家都不通要點名他', function () {
  var ids = ['A', 'B', 'C', 'D', 'E', 'F'];
  function room(dead) {
    return ids.map(function (a) {
      var l = {}; ids.forEach(function (b) { if (a !== b) l[b] = a === dead || b === dead ? ['failed', ''] : UP; });
      return vp(a, l, { me: a === 'A' });
    });
  }
  eq(VMAP.build(room()).links.length, 15);
  eq(VMAP.build(room()).summary.text, '6 個人都互相連通');
  assert(VMAP.build(room('D')).summary.text.indexOf('D 跟大家都還沒通') === 0);
});
test('連線圖：名字要防呆，沒開語音的人不算不通', function () {
  var m = VMAP.build([vp('A', {}, { me: true }), vp('B', {}, { voiceOn: false, name: '<b>x</b>' })]);
  eq(m.links.length, 0);
  var h = VMAP.graphHTML(m, function () { return ''; });
  assert(h.indexOf('<b>x</b>') < 0); assert(h.indexOf('沒開語音') > 0);
});
test('語音修復：路通了但交握卡住，8 秒後要重接，不能顯示已連通', function () {
  var o = { connectionState: 'connecting', iceState: 'connected', halfOpenMs: 3000 };
  eq(MJ.voicePairRepairAction(o), 'none'); eq(MJ.voiceStatusLabel(o), '連線中');
  o.halfOpenMs = 9000; eq(MJ.voicePairRepairAction(o), 'recreate');
  o.recreations = 1; eq(MJ.voicePairRepairAction(o), 'recreate-relay');
  eq(MJ.voicePairRepairAction({ connectionState: 'connected', iceState: 'connected' }), 'none');
  assert(!/iceCandidatePoolSize:/.test(read('app.js')), '預先收集路徑會讓重接卡住，不要加回來');
});

/* ============================================================
   喊牌播報（announcer.js）：假的語音與假的時鐘，唸了什麼都記下來
   ============================================================ */
function loadAnnouncer(over) {
  var now = 1000, timers = [], tid = 0, said = [], cur = null, changes = 0, store = {};
  function add(fn, ms, every) { timers.push({ id: ++tid, at: now + (ms || 0), fn: fn, every: every }); return tid; }
  function clear(id) { timers = timers.filter(function (t) { return t.id !== id; }); }
  function U(text) { this.text = text; }
  var synth = { paused: false, speaking: false, pending: false,
    getVoices: function () { return [{ lang: 'en-US', name: 'e' }, { lang: 'zh-TW', name: 't' }]; },
    resume: function () {}, cancel: function () { cur = null; synth.speaking = false; },
    speak: function (u) { cur = u; synth.speaking = true; if (u.volume !== 0) said.push(u.text); } };
  var win = { speechSynthesis: synth, SpeechSynthesisUtterance: U, MJ: MJ,
    MJSound: { ensureAudio: function () {} } };
  function D() {} D.now = function () { return now; };
  var state = Object.assign({ announceOn: true, turnAnnounceOn: true, announceStyle: 'name',
    announceSpeed: 'medium', peek: { active: false } }, over);
  vm.runInNewContext(read('announcer.js'), { window: win, Date: D, Object: Object,
    localStorage: { setItem: function (k, v) { store[k] = v; } },
    document: { getElementById: function () { return null; } },
    setTimeout: function (f, ms) { return add(f, ms); }, clearTimeout: clear,
    setInterval: function (f, ms) { return add(f, ms, ms); }, clearInterval: clear });
  var A = win.MJAnnouncer;
  A.init(state, { refreshToggles: function () {}, onChange: function () { changes++; } });
  function tick(ms) {
    var end = now + ms;
    for (;;) {
      var t = timers.filter(function (x) { return x.at <= end; }).sort(function (x, y) { return x.at - y.at; })[0];
      if (!t) break;
      now = t.at; if (t.every) t.at += t.every; else clear(t.id);
      t.fn();
    }
    now = end;
  }
  return { A: A, state: state, said: said, store: store, tick: tick, changes: function () { return changes; },
    end: function () { var u = cur; cur = null; synth.speaking = false; if (u && u.onend) u.onend(); } };
}
function finishAll(a) { for (var i = 0; i < 40; i++) { a.end(); a.tick(400); } }

test('播報：名稱加動作分兩段唸，排隊依序唸完才算不忙', function () {
  var a = loadAnnouncer(); a.A.unlockSpeech();
  a.A.speakAction('媽媽', '打', 20, 1);
  a.A.speakAction('弟弟', '碰', 0, 2);
  assert(a.A.announcerBusy(), '唸到一半要算忙');
  finishAll(a);
  eq(a.said, ['媽媽', '打三條', '弟弟', '碰一萬']);
  assert(!a.A.announcerBusy() && a.A.announcerBehind() === 0, '唸完要放行');
  assert(a.changes() > 0, '狀態改變要通知主程式');
});

test('播報：只喊牌名、字牌花牌唸法', function () {
  var a = loadAnnouncer({ announceStyle: 'tile' }); a.A.unlockSpeech();
  a.A.speakAction('媽媽', '打', 20, 1); finishAll(a);
  eq(a.said, ['三條']);
  eq([27, 31, 32, 33, 34].map(a.A.spokenTileName), ['東風', '紅中', '青發', '白板', MJ.tileName(34) + '花']);
});

test('播報：兩個開關各管各的，關掉就不唸也不卡牌局', function () {
  var a = loadAnnouncer({ announceOn: false }); a.A.unlockSpeech();
  a.A.speakAction('媽媽', '打', 20, 1); assert(!a.A.announcerBusy());
  a.A.speak('換你打牌', 'turn'); finishAll(a);
  eq(a.said, ['換你打牌']);
  a.A.toggleTurnAnnounce(); eq([a.state.turnAnnounceOn, a.store['catmj-announce-turn']], [false, '0']);
  a.A.speak('換你打牌', 'turn'); finishAll(a);
  eq(a.said.length, 1);
});

test('播報：瞇牌開始就停，瞇牌中新的不唸、之後也不補唸', function () {
  var a = loadAnnouncer(); a.A.unlockSpeech();
  a.A.speakAction('媽媽', '打', 20, 1); a.A.speakAction('弟弟', '打', 21, 2);
  var n = a.said.length;
  a.state.peek.active = true; a.A.suppressAnnounceForPeek();
  a.A.speakAction('妹妹', '打', 22, 3); finishAll(a);
  a.state.peek.active = false; finishAll(a);
  eq(a.said.length, n); assert(!a.A.announcerBusy());
});

test('播報：手機沒回報唸完時重唸一次就放行，不會卡死', function () {
  var a = loadAnnouncer({ announceStyle: 'tile' }); a.A.unlockSpeech();
  a.A.speakAction('媽媽', '打', 20, 1);
  a.tick(60000); // 一直收不到 onend
  assert(!a.A.announcerBusy(), '不能永遠算忙'); assert(a.said.length <= 2, '最多重唸一次');
});

test('播報：還沒點螢幕先記著，點了才唸；擲骰、結算、縮到背景', function () {
  var a = loadAnnouncer();
  a.A.speak('換媽媽打牌', 'turn'); eq(a.said, []); assert(!a.A.announcerBusy());
  a.A.unlockSpeech(); finishAll(a); eq(a.said, ['換媽媽打牌']);
  a.A.scheduleDice(function () { a.A.speak('擲骰', 'turn'); }, 950);
  assert(a.A.announcerBusy()); a.tick(950); finishAll(a); eq(a.said[1], '擲骰');
  a.A.speakAction('媽媽', '打', 20, 1); a.A.speak('換弟弟打牌', 'turn');
  a.A.dropTurnQueue(); finishAll(a);
  assert(a.said.indexOf('換弟弟打牌') < 0, '結算後不唸換人');
  assert(a.A.keepAliveOn()); a.A.speakAction('媽媽', '打', 20, 1);
  a.A.stopKeepAlive(); a.A.clearForBackground();
  assert(!a.A.keepAliveOn() && !a.A.announcerBusy(), '背景要停');
});

/* ============================================================
   共同大廳（hall.js）：假的網頁與假的連線，不碰家人真正的大廳
   ============================================================ */
section('共同大廳');

function loadHall(over) {
  var now = 1000000, els = {}, sent = [], toasts = [], chats = [], calls = [], timers = [], waits = [], store = {};
  function el() {
    var cls = {}, on = {};
    return { value: '', textContent: '', innerHTML: '', dataset: {}, on: on,
      classList: { add: function (c) { cls[c] = 1; }, remove: function (c) { delete cls[c]; },
        contains: function (c) { return !!cls[c]; },
        toggle: function (c, f) { if (f === undefined ? !cls[c] : f) cls[c] = 1; else delete cls[c]; } },
      addEventListener: function (k, f) { on[k] = f; }, click: function () { on.click && on.click.call(this, {}); },
      querySelector: function () { return null; }, querySelectorAll: function () { return []; },
      appendChild: function () {}, focus: function () {} };
  }
  function $(id) { return els[id] || (els[id] = Object.assign(el(), { parentNode: { insertBefore: function () {} } })); }
  function D() {} D.now = function () { return now; };
  function call(n) { return function () { calls.push([n].concat([].slice.call(arguments))); }; }
  var state = Object.assign({ clientId: 'me', nickname: '主人', avatarId: 'handsome', screen: 'hall', hallJoined: true,
    hallView: 'games', hallPeople: {}, hallRooms: {}, hallChatSeen: {}, hallTimer: null, mode: null, token: null,
    lobbySeats: [], spectators: [], voice: { on: false, scope: 'hall', auto: true } }, over);
  var win = { MJ: MJ, MJSound: { sfx: function () {}, ensureAudio: function () {} }, MJLeaderboard: { lbFetch: call('lbFetch') } };
  vm.runInNewContext(read('hall.js'), { window: win, Date: D,
    sessionStorage: { setItem: function (k, v) { store[k] = v; } },
    document: { getElementById: $, querySelector: function () { return null; }, addEventListener: function () {} },
    setInterval: function (f) { timers.push(f); return timers.length; }, clearInterval: function () {},
    setTimeout: function (f, ms) { waits.push({ f: f, at: now + ms }); return waits.length; },
    clearTimeout: function (i) { if (waits[i - 1]) waits[i - 1].f = null; } });
  var hooks = { currentName: function () { return state.screen === 'entry' && $('entry-nickname').value || state.nickname; }, saveNickname: function (n) { state.nickname = n; },
    showScreen: function (s) { state.screen = s; }, mqttConnect: function (cb) { cb(); }, esc: String,
    mqttPublish: function (t, m, q) { sent.push({ topic: t, msg: m, qos: q }); return true; },
    toast: function (t) { toasts.push(t); }, appendChat: function (m) { chats.push(m); },
    stickerById: function () { return null; }, avatarSVG: function () { return ''; }, matchSettingsText: function () { return '一風'; } };
  ['syncNameInputs', 'resetVoiceMode', 'ensureSubscriptions', 'maybeAutoEnableHallVoice', 'updateVoiceUI', 'startHost',
    'startGuest', 'cancelJoinSearch', 'openSingleSetup', 'openTestMenu', 'refreshToggles', 'stopVoice'].forEach(function (n) { hooks[n] = call(n); });
  win.MJHall.init(state, hooks);
  win.MJHall.bindUI();
  return { H: win.MJHall, state: state, $: $, sent: sent, toasts: toasts, chats: chats, store: store, timers: timers,
    later: function (ms) { now += ms; waits.forEach(function (w) { if (w.f && w.at <= now) { var f = w.f; w.f = null; f(); } }); }, called: function (n) { return calls.filter(function (c) { return c[0] === n; }); } };
}
function hallRoomMsg(over) {
  return Object.assign({ type: 'room', game: 'mahjong', roomId: 'r1', roomCode: '1234', name: '媽媽的房間', hostName: '媽媽',
    hostClientId: 'mom', humans: 1, spectators: 0, status: 'waiting', roundsTotal: 4, aiLevel: 'normal', ts: 1 }, over);
}

test('大廳：有人開房間等你，只列還沒開始、有位子、別人開的；沒人開就不出現', function () {
  var a = loadHall(), T = a.H.topicHallRooms(), show = function () { return a.$('hall-hot-list').innerHTML; };
  a.H.renderHall(); assert(!show());
  a.H.hallOnMessage(T, hallRoomMsg()); assert(/台灣麻將/.test(show()) && /媽媽開的/.test(show()) && /1 人在等/.test(show()) && !a.$('hall-hot').classList.contains('hidden'));
  a.H.hallOnMessage(T, hallRoomMsg({ humans: 4 })); assert(!show(), '坐滿不列');
  a.H.hallOnMessage(T, hallRoomMsg({ status: 'playing' })); assert(!show() && a.$('hall-hot').classList.contains('hidden'), '開打不列');
});
test('大廳：14 個遊戲都有分類、不重複，標題寫的數量正確，連線遊戲都能直接加入', function () {
  var html = read('index.html'), hall = read('hall.js'), part = html.slice(html.indexOf('id="hall-games"'), html.indexOf('id="btn-hall-leaderboard"')), sum = 0;
  part.split('data-group="').slice(1).forEach(function (g) {
    var n = (g.match(/id="btn-enter-/g) || []).length; sum += n;
    eq(Number(/<small>(\d+) 個遊戲/.exec(g)[1]), n); assert(part.indexOf('data-cat="' + g.slice(0, g.indexOf('"')) + '"') > 0);
  });
  eq(sum, (html.match(/id="btn-enter-(?!hall")/g) || []).length);
  (part.match(/id="btn-enter-\w+/g) || []).forEach(function (x) { var g = x.slice(14); assert(hall.indexOf("['" + g + "', '") > 0, g + ' 沒列進「有人開房間等你」'); });
  ['avalon', 'bang', 'banqi', 'big2', 'bluff', 'boom', 'draw', 'eleven', 'sketch', 'spy', 'stairs', 'tale'].forEach(function (g) { assert(/joinRoom:/.test(read(g + '.js')), g); });
});

test('大廳：主程式有把 hall.js 需要的功能全部接上', function () {
  var need = (read('hall.js').match(/= h\.(\w+);/g) || []).map(function (x) { return x.slice(4, -1); });
  var given = /HALL\.init\(state, \{([\s\S]*?)\}\);/.exec(read('app.js'))[1];
  assert(need.length > 15);
  need.forEach(function (n) { assert(new RegExp('\\b' + n + ': ' + n + '\\b').test(given), 'app.js 沒接 ' + n); });
});

test('大廳：進大廳會告訴家人我在線上，每 4 秒報一次，計時器不重複', function () {
  var a = loadHall({ screen: 'entry', hallJoined: false });
  a.$('btn-enter-hall').click();
  eq([a.sent.length, a.sent[0].msg.type, a.state.screen], [1, 'name-check', 'entry'], '先問有沒有同名');
  a.sent.length = 0; a.later(1500);
  eq([a.state.screen, a.state.hallJoined, a.state.hallView], ['hall', true, 'games']);
  eq([a.sent[0].topic, a.sent[0].msg.name, a.sent[0].msg.status], [a.H.topicHallPresence(), '主人', 'hall']);
  a.H.startHallTimer(); eq(a.timers.length, 1);
  a.timers[0](); eq(a.sent.length, 2);
  eq([a.called('lbFetch').length, a.called('maybeAutoEnableHallVoice').length], [1, 1]);
});

/* 同名：幾支假手機接在同一條假連線上 */
function hallPhones() {
  var phones = [];
  function flush() {
    for (var again = true, n = 0; again && n < 50; n++) {
      again = false;
      phones.forEach(function (p) {
        p.sent.splice(0).forEach(function (s) {
          again = true;
          if (s.topic !== p.H.topicHallPresence()) return;
          phones.forEach(function (q) { if (q !== p && !q.off && !p.off) q.H.hallOnMessage(s.topic, JSON.parse(JSON.stringify(s.msg))); });
        });
      });
    }
  }
  return {
    add: function (id, name, over) {
      var p = loadHall(Object.assign({ clientId: id, nickname: name, screen: 'entry', hallJoined: false }, over));
      phones.push(p); return p;
    },
    enter: function (p) { p.$('btn-enter-hall').click(); flush(); },
    wait: function (ms) {
      for (var t = 0; t < ms; t += 500) phones.forEach(function (p) {
        p.later(500); p.clock = (p.clock || 0) + 500;
        if (p.clock % 4000 === 0 && !p.off && p.state.hallJoined) p.H.publishHallPresence();
        flush();
      });
    }, flush: flush };
}
function where(p) { return [p.state.screen, p.state.hallJoined]; }
var IN = ['hall', true], OUT = ['entry', false];

test('同名：大廳已經有人用的名字，第二個人進不去，改名後才能進', function () {
  var net = hallPhones(), a = net.add('a', '媽媽'), b = net.add('b', ' 媽 媽');
  net.enter(a); net.wait(2000); eq(where(a), IN);
  net.enter(b); eq(where(b), OUT);
  assert(/已經有人在用/.test(b.$('entry-name-error').textContent));
  eq(b.$('btn-enter-hall').disabled, false, '按鈕要能再按');
  net.wait(8000); eq([where(a), where(b)], [IN, OUT]);
  b.$('entry-nickname').value = '阿姨'; net.enter(b); net.wait(2000);
  eq([where(a), where(b), b.state.nickname], [IN, IN, '阿姨']);
});

test('同名：正在打牌的人名字也不能被用，而且不會被打斷', function () {
  var net = hallPhones(), a = net.add('a', '媽媽'), b = net.add('b', '媽媽');
  net.enter(a); net.wait(2000);
  a.state.mode = 'host'; a.state.screen = 'game';
  net.enter(b); net.wait(6000);
  eq([a.state.screen, where(b)], ['game', OUT]);
});

test('同名：打開網頁自動回大廳，後來的退回姓名頁，先來的不受影響', function () {
  ['a', 'z'].forEach(function (first) { // 跟代號大小無關
    var net = hallPhones(), a = net.add(first, '媽媽'), b = net.add('m', '媽媽');
    net.enter(a); net.wait(9000);
    b.H.enterHall({ auto: true }); net.flush(); net.wait(5000);
    eq([where(a), where(b)], [IN, OUT]);
    eq(b.called('stopVoice').length, 1, '退出時語音要關');
  });
});

test('同名：兩個人同時進來，最後剛好留一個', function () {
  [['a', 'b'], ['b', 'a']].forEach(function (ids) {
    var net = hallPhones(), a = net.add(ids[0], '媽媽'), b = net.add(ids[1], '媽媽');
    a.H.enterHall({ auto: true }); b.H.enterHall({ auto: true }); net.flush(); net.wait(20000);
    eq([a, b].filter(function (p) { return p.state.hallJoined; }).length, 1);
  });
});

test('同名：關掉的手機過 15 秒就不算；離開很久才回來的要讓給現在用的人', function () {
  var net = hallPhones(), a = net.add('a', '媽媽'), b = net.add('b', '媽媽');
  net.enter(a); net.wait(4000); a.off = true; net.wait(20000);
  net.enter(b); net.wait(6000); eq(where(b), IN);
  a.off = false; net.wait(6000); eq([where(a), where(b)], [OUT, IN]);
});

test('同名：自己重新整理、舊版手機、連不上線', function () {
  var net = hallPhones(), a = net.add('a', '媽媽'); net.enter(a); net.wait(9000);
  a.H.enterHall(); net.wait(5000); eq(where(a), IN, '同一支手機不會擋自己');
  // 舊版沒有 nameAge：剛進來就遇到算他先；我用很久了他才出現就不讓
  var old = { type: 'presence', clientId: 'old', name: '媽媽', status: 'hall' }, p = a.H.topicHallPresence();
  a.H.hallOnMessage(p, old); eq(where(a), IN);
  var c = loadHall({ nickname: '爸爸', screen: 'entry', hallJoined: false });
  c.H.enterHall({ auto: true }); c.later(3000);
  c.H.hallOnMessage(p, Object.assign({}, old, { name: '爸爸' })); eq(where(c), OUT);
});

test('同名：在大廳改名字，不能改成別人的', function () {
  var net = hallPhones(), a = net.add('a', '媽媽'), b = net.add('b', '阿姨');
  net.enter(a); net.wait(2000); net.enter(b); net.wait(5000);
  b.state.screen = 'entry'; b.$('entry-nickname').value = '媽媽'; net.enter(b);
  eq([b.state.screen, b.state.nickname], ['entry', '阿姨']);
  b.$('entry-nickname').value = '阿姨'; net.enter(b); eq(b.state.screen, 'hall');
});

test('大廳：在線名單以自己手機的時間算，15 秒沒消息才消失', function () {
  var a = loadHall(), p = a.H.topicHallPresence();
  a.H.hallOnMessage(p, { type: 'presence', clientId: 'mom', name: '媽媽', status: 'hall', ts: 1 }); // 對方時鐘很慢
  a.H.hallOnMessage(p, { type: 'presence', clientId: 'me', name: '自己', ts: 1 });
  eq(Object.keys(a.state.hallPeople), ['mom'], '自己的不收');
  assert(a.$('hall-people').innerHTML.indexOf('媽媽') >= 0);
  a.later(14000); a.H.pruneHall(); eq(Object.keys(a.state.hallPeople).length, 1);
  a.later(2000); a.H.pruneHall(); eq(Object.keys(a.state.hallPeople).length, 0);
  assert(a.$('hall-people').innerHTML.indexOf('媽媽') < 0, '畫面也要拿掉');
});

test('大廳：房間出現、關掉；麻將、大老二、白癡大老二各算各的', function () {
  var a = loadHall({ hallView: 'mahjong' }), r = a.H.topicHallRooms();
  a.H.hallOnMessage(r, hallRoomMsg());
  a.H.hallOnMessage(r, hallRoomMsg({ roomId: 'b1', game: 'big2', name: '大老二房' }));
  a.H.hallOnMessage(r, hallRoomMsg({ roomId: 'i1', game: 'big2', variant: 'idiot', name: '白癡房' }));
  eq(a.$('hall-rooms').dataset.count, 1);
  assert(/媽媽的房間/.test(a.$('hall-rooms').innerHTML) && !/大老二房|白癡房/.test(a.$('hall-rooms').innerHTML));
  eq(['mahjong', 'big2', 'idiot2'].map(function (g) { return /^1 間房間/.test(a.$('hall-' + g + '-meta').textContent); }), [true, true, true]);
  a.H.hallOnMessage(r, { type: 'room-closed', roomId: 'r1', hostClientId: 'mom' });
  assert(/還沒有房間/.test(a.$('hall-rooms').innerHTML));
});

test('大廳：聊天只在大廳和等待房間收，開打後不打擾，同一句只顯示一次', function () {
  var a = loadHall(), c = a.H.topicHallChat(), m = { type: 'hall-chat', id: 'x1', clientId: 'mom', name: '媽媽', text: '吃飯了' };
  a.H.hallOnMessage(c, m); a.H.hallOnMessage(c, m);
  eq([a.chats.length, a.chats[0].text, a.toasts.length], [1, '吃飯了', 1]);
  a.state.mode = 'guest'; a.state.screen = 'lobby'; assert(a.H.hallChatOn(), '等待房間要收');
  a.state.screen = 'game'; a.state.game = {};
  a.H.hallOnMessage(c, Object.assign({}, m, { id: 'x2' })); eq(a.chats.length, 1);
  var b = loadHall(); eq(b.H.chatSeen(b.H.publishHallChat({ text: '好' })), true);
  eq([b.sent[0].topic, b.sent[0].msg.text, b.sent[0].qos], [c, '好', 1]);
});

test('大廳：房主才廣播房間，關房間要通知大家', function () {
  var g = loadHall({ mode: 'guest', token: 't1' }); g.H.publishHallRoomAd(); g.H.publishHallRoomClosed(); eq(g.sent.length, 0);
  var a = loadHall({ mode: 'host', token: 't1', roomName: '主人的房間', lobbySeats: [{}, {}, null, null], roomRounds: 4, roomAiLevel: 'hard' });
  a.H.publishHallRoomAd();
  eq([a.sent[0].msg.roomId, a.sent[0].msg.humans, a.sent[0].msg.status], ['t1', 2, 'waiting']);
  a.state.inMatch = true; a.H.publishHallRoomAd(); eq(a.sent[1].msg.status, 'playing');
  a.H.publishHallRoomClosed(); eq([a.sent[2].msg.type, a.sent[2].qos], ['room-closed', 1]);
});

test('大廳：選遊戲、返回、開房間、選單按鈕都有作用，會記住在哪一層', function () {
  var a = loadHall();
  [['btn-enter-mahjong', 'mahjong'], ['btn-enter-big2', 'big2'], ['btn-enter-idiot2', 'idiot2'], ['btn-hall-back', 'games']].forEach(function (x) {
    a.$(x[0]).click(); eq([a.state.hallView, a.store['catmj-hall-view']], [x[1], x[1]]);
  });
  [['btn-enter-mahjong', 'btn-hall-multi', 'mahjong'], ['btn-enter-big2', 'btn-hall-big2-multi', 'big2'], ['btn-enter-idiot2', 'btn-hall-idiot2-multi', 'idiot2']].forEach(function (x) {
    a.$(x[0]).click(); eq([a.state.hallMulti, a.store['catmj-hall-multi']], [false, ''], '進來先看到單人／多人');
    a.$(x[1]).click(); eq([a.state.hallView, a.state.hallMulti, a.store['catmj-hall-multi']], [x[2], true, '1'], '按多人遊玩看房間');
    a.$('btn-hall-back').click(); eq([a.state.hallView, a.state.hallMulti], ['games', false]);
  });
  a.$('hall-room-name').value = '一起玩'; a.$('btn-hall-create').click();
  eq(a.called('startHost')[0][1], { fromHall: true, roomName: '一起玩' });
  a.$('hall-menu').classList.add('hidden');
  a.$('btn-hall-menu').click(); assert(!a.$('hall-menu').classList.contains('hidden'));
  a.H.closeHallMenu(); assert(a.$('hall-menu').classList.contains('hidden'));
});

/* ============================================================
   排行榜（leaderboard.js）：假的雲端與假的手機儲存，不碰真資料
   ============================================================ */
section('排行榜');

/* 假 Promise：立刻執行，測試不用等 */
function SyncP(run) {
  var self = this; self.ok = true; self.v = undefined;
  if (run) run(function (v) { self.v = v; }, function (e) { self.ok = false; self.v = e; });
}
SyncP.resolve = function (v) { if (v instanceof SyncP) return v; var p = new SyncP(); p.v = v; return p; };
SyncP.reject = function (e) { var p = new SyncP(); p.ok = false; p.v = e; return p; };
SyncP.prototype.then = function (a, b) {
  var f = this.ok ? a : b;
  if (!f) return this;
  try { return SyncP.resolve(f(this.v)); } catch (e) { return SyncP.reject(e); }
};
SyncP.prototype.catch = function (b) { return this.then(null, b); };

function loadLb(state) {
  var cloud = { online: true, puts: [], gets: [], store: {} }, saved = {};
  state.nickname = '主人';
  var win = { MJ: MJ, MJSound: { sfx: function () {}, ensureAudio: function () {} }, addEventListener: function () {} };
  vm.runInNewContext(read('leaderboard.js'), { window: win, Promise: SyncP,
    document: { getElementById: function () { return { classList: { contains: function () { return true; } } }; } },
    localStorage: { getItem: function (k) { return k in saved ? saved[k] : null; }, setItem: function (k, v) { saved[k] = v; } },
    fetch: function (url, opts) {
      if (!cloud.online) return SyncP.reject(new Error('斷線'));
      if (opts && opts.method === 'PUT') {
        var id = url.replace(/^.*\/|\.json$/g, '');
        cloud.puts.push(id); cloud.store[id] = JSON.parse(opts.body);
      }
      if (!opts || opts.method !== 'PUT') cloud.gets.push(decodeURIComponent(url.replace(/^.*\/matches/, '')));
      var one = /matches\/([^/]+)\.json$/.exec(url), data = one ? cloud.store[one[1]] || null : cloud.store;
      if (/shallow=true/.test(url)) { data = {}; Object.keys(cloud.store).forEach(function (k) { data[k] = true; }); }
      else if (/orderBy=/.test(url)) { data = {}; Object.keys(cloud.store).forEach(function (k) { if (k >= 'stairs') data[k] = cloud.store[k]; }); }
      return SyncP.resolve({ ok: true, json: function () { return JSON.parse(JSON.stringify(data)); } });
    },
    setTimeout: function () { return 1; }, clearTimeout: function () {},
    setInterval: function () { return 1; }, clearInterval: function () {} });
  win.MJLeaderboard.init(state, { esc: String, avatarSVG: function () { return ''; }, currentName: function () { return '主人'; } });
  return { lb: win.MJLeaderboard, cloud: cloud };
}
function lbState(extra) {
  var s = { mode: 'single', matchId: 'm1', roomAiLevel: 'hard',
    lbSeatPlayers: [{ name: '主人', isAI: false }, { name: '媽媽', isAI: true }, { name: '弟弟', isAI: true }, { name: '妹妹', isAI: true }],
    game: { settlement: { type: 'win', winner: 0, discarder: 1, selfDraw: false, totalTai: 3, payments: [110, -110, 0, 0] } } };
  Object.keys(extra || {}).forEach(function (k) { s[k] = extra[k]; });
  return s;
}

test('麻將一局計分：送上雲端一次，同一局重複呼叫不重複計分', function () {
  var a = loadLb(lbState());
  assert(a.lb.lbScoreMahjongHand(), '第一次要計分');
  assert(!a.lb.lbScoreMahjongHand(), '同一局不能再計');
  eq(a.cloud.puts, ['mj-m1-h0']);
  var m = a.cloud.store['mj-m1-h0'];
  eq([m.game, m.type, m.difficulty], ['mahjong', 'solo', 'hard']);
  eq(m.players.map(function (p) { return p.points; }), [8, -8, 1, 1], '胡 3 台：+8／-8／平 +1');
});

test('測試局、觀戰測試、客人都不計分；兩個真人進真人榜', function () {
  [{ huTest: true }, { spectatorTest: true }, { layoutTest: true }, { mode: 'guest' }].forEach(function (x) {
    var a = loadLb(lbState(x));
    assert(!a.lb.lbScoreMahjongHand(), JSON.stringify(x) + ' 不該計分');
    eq(a.cloud.puts, []);
  });
  var b = loadLb(lbState({ mode: 'host' }));
  b.lb.lbSeatBecameHuman(1, '老婆', 'beauty');
  b.lb.lbScoreMahjongHand();
  eq([b.cloud.store['mj-m1-h0'].type, b.cloud.store['mj-m1-h0'].players[1].name], ['human', '老婆']);
});

test('斷線時先存在手機，連上後自動補送', function () {
  var a = loadLb(lbState());
  a.cloud.online = false;
  a.lb.lbScoreMahjongHand();
  eq(a.cloud.puts, []);
  eq(a.lb.lbMatches().length, 1, '斷線時自己仍看得到');
  a.cloud.online = true;
  a.lb.lbFetch(true);
  eq(a.cloud.puts, ['mj-m1-h0']);
  a.lb.lbFetch(true);
  eq(a.cloud.puts.length, 1, '補送過就不再送');
});

test('排行榜更新：第一次拿整份，之後只拿新的；雲端刪掉的跟著刪，下樓梯每次重拿', function () {
  function m(ts) { return { ts: ts, game: 'big2', type: 'human', players: [1, 2, 3, 4].map(function (r, i) { return { name: '人' + i, human: true, money: 0, points: 0, rank: r }; }) }; }
  var a = loadLb(lbState()), i;
  for (i = 0; i < 20; i++) a.cloud.store['b2-' + i] = m(i);
  a.cloud.store['stairs-x'] = { game: 'stairs', floor: 5 };
  a.lb.lbFetch(true); eq(a.cloud.gets, ['.json']); eq(a.lb.lbMatches().length, 20);
  a.cloud.gets.length = 0; a.cloud.store['i2-new'] = m(99); delete a.cloud.store['b2-3']; a.cloud.store['stairs-x'] = { game: 'stairs', floor: 9 };
  a.lb.lbFetch(true);
  eq(a.cloud.gets, ['.json?shallow=true', '.json?orderBy="$key"&startAt="stairs"', '/i2-new.json']);
  eq(Object.keys(a.lb.lbRaw()).sort(), Object.keys(a.cloud.store).sort()); eq(a.lb.lbRaw()['stairs-x'].floor, 9);
  eq(a.lb.lbMatches().length, 20);
  a.cloud.gets.length = 0; for (i = 0; i < 30; i++) a.cloud.store['mj-' + i] = m(i);
  a.lb.lbFetch(true); eq(a.cloud.gets, ['.json?shallow=true', '.json'], '缺太多就整份拿'); eq(a.lb.lbMatches().length, 50);
});

test('大老二舊紀錄照名次用新積分重算，同分平分，中途離開不重算', function () {
  function m(ranks, pts, leave, game) { return { ts: 1, game: game || 'big2', type: 'human', leave: !!leave, players: ranks.map(function (r, i) { return { name: '人' + i, human: true, money: 0, points: pts[i], rank: r }; }) }; }
  function p(x) { return MJ.lbNormalizeMatch(x).players.map(function (q) { return q.points; }); }
  eq(p(m([1, 2, 3, 4], [30, -15, -10, -5])), [15, -10, 0, 5]); eq(p(m([4, 3, 2, 1], [-5, -10, -15, 30], false, 'idiot2')), [5, 0, -10, 15]);
  eq(p(m([1, 2, 2, 4], [30, -12.5, -12.5, -5])), [15, -5, -5, 5]); eq(p(m([1, 2, 3, 3], [30, -15, -7.5, -7.5])), [15, -10, 2.5, 2.5]);
  eq(p(m([4, 1, 1, 1], [-2, 0, 0, 0], true)), [-2, 0, 0, 0]); eq(p(m([1, 2, 3, 4], [8, -8, 1, 1], false, 'mahjong')), [8, -8, 1, 1]);
});
test('大老二排行榜分開算小頭、中頭、大頭；付 0 元的局也算贏輸', function () {
  function m(ts, ranks, money, leave) { return { ts: ts, game: 'big2', type: 'human', leave: !!leave, players: ranks.map(function (r, i) { return { name: '人' + i, human: true, money: money[i], points: leave ? (i ? 0 : -10) : 0, rank: r }; }) }; }
  var L = MJ.lbMatchList({ a: m(1, [1, 2, 3, 4], [100, -50, -30, -20]), b: m(2, [1, 2, 3, 4], [0, 0, 0, 0]), c: m(3, [3, 1, 4, 2], [0, 0, 0, 0]), d: m(4, [4, 1, 1, 1], [0, 0, 0, 0], true) }), R = {};
  MJ.lbStandings(L, 'big2-human').forEach(function (r) { R[r.name] = [r.wins, r.small, r.mid, r.big, r.losses, r.matches]; });
  eq(['人0', '人1', '人2', '人3'].map(function (n) { return R[n]; }), [[2, 0, 1, 0, 2, 4], [1, 0, 0, 2, 2, 4], [0, 1, 2, 0, 3, 4], [0, 2, 0, 1, 3, 4]]);
  var v = MJ.lbPersonal(L, '人0', 'big2').vs.filter(function (x) { return x.name === '人1'; })[0]; eq([v.w, v.l], [2, 1]);
});
test('大老二、白癡大老二中途離開扣 10 分，不影響麻將', function () {
  ['big2', 'idiot2'].forEach(function (g) { var a = loadLb(lbState()); a.lb.lbSubmitLeave({ id: 'leave-2', game: g, myIndex: 1, players: [{ name: '媽媽' }, { name: '主人', human: true }, { name: '弟弟' }, { name: '妹妹' }] }); eq(a.cloud.store['leave-2'].players.map(function (p) { return p.points; }), [0, -10, 0, 0]); });
});
test('麻將中途離開只扣自己 2 分', function () {
  var a = loadLb(lbState());
  a.lb.lbSubmitLeave({ id: 'leave-1', game: 'mahjong', difficulty: 'normal', myIndex: 0,
    players: [{ name: '主人', human: true }, { name: '媽媽' }, { name: '弟弟' }, { name: '妹妹' }] });
  var m = a.cloud.store['leave-1'];
  eq(m.leave, true);
  eq(m.players.map(function (p) { return p.points; }), [-2, 0, 0, 0]);
});

/* ============================================================
   小朋友下樓梯
   ============================================================ */
section('小朋友下樓梯：規則');

var ST = require(path.join(__dirname, '..', 'stairs-engine.js'));
var SV = require(path.join(__dirname, '..', 'stairs-voice.js'));
/* 把人物放到指定種類的平台正上方，走到踩上去為止 */
function stairsLandOn(type, hp, floor) {
  var g = ST.create({ rnd: seeded(1) }), p = g.players[0], f = floor || 5;
  p.hp = hp; p.floor = f - 1;
  g.platforms = [
    { floor: f, x: 210, y: 300, w: 105, type: type, t: 0, gone: false },
    { floor: f + 1, x: 330, y: 366, w: 105, type: 'normal', t: 0, gone: false }
  ];
  p.x = 210; p.y = 270; p.on = -1;
  for (var i = 0; i < 60 && p.floor < f; i++) ST.step(g, 0);
  eq(p.floor, f, '要踩到平台');
  return g;
}
/* 兩人站在同一塊很寬的地板上 */
function stairsPair(x1, x2) {
  var g = ST.create({ players: 2, rnd: seeded(1) });
  g.platforms[0].w = 900; g.players[0].x = x1; g.players[1].x = x2;
  return g;
}
function stairsRun(g, dirs, n) { for (var i = 0; i < n; i++) ST.step(g, dirs); return g; }

test('五顆愛心：被刺扣半顆、每 10 層補半顆、最多五顆', function () {
  eq(ST.MAX_HP, 10); eq(ST.HURT, 1);
  eq(stairsLandOn('spike', 8).players[0].hp, 7);
  eq(stairsLandOn('normal', 5).players[0].hp, 5, '一般地板不補');
  eq(stairsLandOn('normal', 5, 10).players[0].hp, 6, '第 10 層補半顆');
  eq(stairsLandOn('normal', 10, 20).players[0].hp, 10, '不超過五顆');
  var g = stairsLandOn('spike', 1);
  eq([g.over, g.players[0].why], [true, 'spike']);
});

test('彈簧往上彈、輸送帶會帶著走、翻轉平台會讓人掉下去', function () {
  assert(stairsLandOn('spring', 5).players[0].vy < 0, '彈簧要往上');
  var l = stairsRun(stairsLandOn('left', 5), 0, 12), r = stairsRun(stairsLandOn('right', 5), 0, 12);
  assert(l.players[0].x < 210 && r.players[0].x > 210, '輸送帶方向');
  var f = stairsRun(stairsLandOn('flip', 5), 0, 30);
  assert(f.platforms[0].gone && f.players[0].on < 0, '翻掉後要往下掉');
});

test('站著不動被帶到頂端會扣半顆，並穿過平台往下掉', function () {
  var g = ST.create({ rnd: seeded(2) }), p = g.players[0];
  for (var i = 0; i < 900 && p.hp === 10; i++) ST.step(g, 0);
  eq([p.hp, p.on], [9, -1]);
});

test('掉出底部就結束，最後畫面還看得到人', function () {
  var g = ST.create({ rnd: seeded(3) }), p = g.players[0];
  g.platforms = [{ floor: 9999, x: 60, y: 5000, w: 105, type: 'normal', t: 0, gone: false }];
  p.on = -1; p.x = 300;
  stairsRun(g, 0, 300);
  eq([g.over, p.why], [true, 'fall']);
  assert(g.snap.y > g.size.h - 40 && g.snap.y < g.size.h + 10, '快掉出去的那一刻，y=' + g.snap.y);
  var t = g.time; ST.step(g, 1); eq(g.time, t, '結束後不再變動');
});

test('平台：1～4 人都走得到、不超出牆、前 3 層普通、尖刺不連續', function () {
  [1, 2, 3, 4].forEach(function (n) {
    var s = ST.sizeFor(n), rnd = seeded(n), x = s.w / 2, type = 'normal', seen = {};
    for (var floor = 1; floor <= 2000; floor++) {
      var nx = ST.pickX(x, s, rnd), nt = ST.pickType(floor, type, rnd), d = Math.abs(nx - x);
      assert(d >= s.minDx - 0.01 && d <= s.maxDx + 0.01, n + ' 人距離 ' + d);
      assert(nx - s.plat / 2 >= 0 && nx + s.plat / 2 <= s.w, '超出牆');
      if (floor <= 3) eq(nt, 'normal');
      assert(!(nt === 'spike' && type === 'spike'), '尖刺連續');
      seen[nt] = 1; x = nx; type = nt;
    }
    eq(Object.keys(seen).length, 6);
  });
});

test('速度：慢 < 普通 < 快，越往下越快', function () {
  var v = ['slow', 'normal', 'fast'].map(function (s) { return ST.scrollSpeed(ST.create({ speed: s })); });
  assert(v[0] < v[1] && v[1] < v[2]);
  var g = ST.create({}); g.floor = 50; assert(ST.scrollSpeed(g) > v[1]);
});

section('小朋友下樓梯：互推');

test('對方沒按鍵：兩人一起用跑步一半的速度前進', function () {
  [[1, 0, 100, 124], [0, -1, 300, 324]].forEach(function (c) {
    var g = stairsPair(c[2], c[3]), half = g.size.walk / 2;
    stairsRun(g, [c[0], c[1]], 60);
    [0, 1].forEach(function (i) {
      assert(Math.abs(Math.abs(g.players[i].x - c[2 + i]) - half) < 0.5, '走了 ' + (g.players[i].x - c[2 + i]));
    });
  });
});

test('對方按反方向就頂住；往外走就分開', function () {
  var g = stairsRun(stairsPair(200, 224), [1, -1], 60);
  eq(g.players.map(function (p) { return Math.round(p.x); }), [200, 224]);
  g = stairsRun(stairsPair(200, 224), [-1, 1], 30);
  assert(g.players[1].x - g.players[0].x > 200, '往外走要用正常速度');
});

test('把人推出地板邊緣，他就會掉下去', function () {
  var g = ST.create({ players: 2, rnd: seeded(1) }), pl = g.platforms[0];
  g.players[0].x = pl.x + 10; g.players[1].x = pl.x + 34;
  var i = 0; while (g.players[1].on === 0 && i++ < 90) ST.step(g, [1, 0]);
  eq([g.players[0].on, g.players[1].on], [0, -1]);
});

test('推到牆邊：不穿牆、不穿過對方', function () {
  var g = stairsRun(stairsPair(380, 410), [1, 0], 60), w = g.size.w;
  assert(g.players[1].x <= w - 14 + 0.001 && g.players[0].x <= g.players[1].x - ST.BODY_W + 0.01, JSON.stringify(g.players.map(function (p) { return p.x; })));
  g = stairsRun(stairsPair(60, 90), [0, -1], 60);
  assert(g.players[0].x >= 14 - 0.001 && g.players[1].x >= g.players[0].x + ST.BODY_W - 0.01);
});

test('2～4 人亂跑亂推 600 局：從不穿牆、不互相穿過、不越疊越深', function () {
  [2, 3, 4].forEach(function (n) {
    for (var s = 0; s < 200; s++) {
      var rnd = seeded(s * 7 + n), g = ST.create({ players: n, rnd: seeded(s) }), d = [0, 0, 0, 0].slice(0, n), prev = null;
      while (!g.over && g.time < 25) {
        if (rnd() < 0.08) d = d.map(function () { return Math.floor(rnd() * 3) - 1; });
        prev = g.players.map(function (p) { p.hp = 10; return { x: p.x, y: p.y }; });
        ST.step(g, d);
        for (var i = 0; i < n; i++) {
          var p = g.players[i]; if (p.dead) continue;
          if (p.x < 14 - 1e-6 || p.x > g.size.w - 14 + 1e-6) fail('穿牆 x=' + p.x);
          for (var j = i + 1; j < n; j++) {
            var q = g.players[j], a = prev[i], b = prev[j], lim = ST.BODY_H * 0.8;
            if (q.dead || Math.abs(p.y - q.y) >= lim || Math.abs(a.y - b.y) >= lim) continue;
            if ((p.x - q.x) * (a.x - b.x) < 0) fail('互相穿過');
            var now = ST.BODY_W - Math.abs(p.x - q.x);
            if (now > 0.05 && now > ST.BODY_W - Math.abs(a.x - b.x) + 0.05) fail('重疊變深 ' + now);
          }
        }
      }
    }
  });
});

test('活到最後的人贏；先出局的層數留著；斷線算出局', function () {
  var g = ST.create({ players: 3, rnd: seeded(1) });
  g.players[1].floor = 7;
  ST.leave(g, 1);
  eq([g.over, g.players[1].dead, g.players[1].why, g.players[1].floor], [false, true, 'left', 7]);
  g.players[0].hp = 1; g.platforms[0].type = 'spike'; ST.land(g, g.players[0], g.platforms[0]);
  eq([g.over, g.players[0].why], [false, 'spike']);
  ST.leave(g, 2);
  eq([g.over, g.winner], [true, 2]);
  eq(ST.ranking(g).map(function (p) { return p.i; }), [2, 0, 1]);
  eq(g.snap.i, 2, '最後畫面是最後那個人');
});

section('小朋友下樓梯：叫聲與排行榜');

var voices = MJ.AVATARS.filter(function (a) { return !a.voice; }).map(function (a) { return a.id; });
test('小鳥頭像：15 隻都有圖、借得到叫聲、代號能通過下樓梯的檢查', function () {
  var imgs = require(path.join(__dirname, '..', 'birds.js')).MJBirds;
  var birds = MJ.AVATARS.filter(function (a) { return /^bird/.test(a.id); });
  eq(birds.length, 15); eq(Object.keys(imgs), birds.map(function (a) { return a.id; }));
  birds.forEach(function (a) {
    assert(/^data:image\/webp;base64,/.test(imgs[a.id].img), a.id + ' 沒有圖');
    assert(voices.indexOf(a.voice) >= 0, a.id + ' 借不到叫聲');
    eq(MJ.normalizeAvatarId(a.id), a.id);
    eq(ST.normRecord({ game: 'stairs', type: 'solo', speed: 'normal', name: '主人', avatar: a.id, floor: 5, ts: 1 }).avatar, a.id);
  });
});
test('狗狗頭像：15 張都有圖、借得到叫聲、代號能通過檢查', function () {
  var imgs = require(path.join(__dirname, '..', 'dogs.js')).MJDogs;
  var dogs = MJ.AVATARS.filter(function (a) { return /^dog[a-o]$/.test(a.id); });
  eq(dogs.length, 15); eq(Object.keys(imgs), dogs.map(function (a) { return a.id; }));
  dogs.forEach(function (a) {
    assert(/^data:image\/webp;base64,/.test(imgs[a.id].img), a.id + ' 沒有圖');
    eq(MJ.normalizeAvatarId(a.id), a.id); eq(a.voice, 'dog');
    eq(ST.normRecord({ game: 'stairs', type: 'solo', speed: 'normal', name: '主人', avatar: a.id, floor: 5, ts: 1 }).avatar, a.id);
  });
});
test('自己的照片：代號跟內容綁在一起，亂寫的代號和圖都不收', function () {
  var PH = require(path.join(__dirname, '..', 'photos.js')), img = 'data:image/jpeg;base64,/9j/4AAQ', id = PH.idOf(img);
  assert(PH.valid(id) && MJ.isPhotoAvatar(id), id); eq(MJ.normalizeAvatarId(id), id);
  assert(PH.idOf(img + 'A') !== id, '內容不同代號就不同');
  eq(ST.normRecord({ game: 'stairs', type: 'solo', speed: 'normal', name: '主人', avatar: id, floor: 5, ts: 1 }).avatar, id);
  ['ph-"><script>', 'ph-', 'PH-abcdefgh', 5, null].forEach(function (x) { eq(MJ.normalizeAvatarId(x, 'cat'), 'cat'); });
  eq([PH.okImage(img), PH.okImage('data:image/svg+xml;base64,AAAA'), PH.okImage(img + '"'), PH.okImage('data:image/jpeg;base64,' + new Array(40002).join('A'))], [true, false, false, false]);
});
test('叫聲：12 個人物都有 2×3 種真人叫聲，解得開、不破音、長度合理', function () {
  var cries = require(path.join(__dirname, '..', 'stairs-cries.js'));
  eq(Object.keys(cries).length, voices.length * SV.KINDS.length * SV.COUNT);
  voices.forEach(function (id) {
    SV.KINDS.forEach(function (k) {
      for (var n = 1; n <= SV.COUNT; n++) {
        var name = id + '_' + k[0] + n, d = SV.decode(cries[name]), peak = 0, sum = 0;
        for (var i = 0; i < d.length; i++) { peak = Math.max(peak, Math.abs(d[i])); sum += d[i] * d[i]; }
        assert(peak > .3 && peak < .95, name + ' 音量 ' + peak);
        assert(Math.sqrt(sum / d.length) > .1, name + ' 太小聲');
        var sec = d.length / 24000;
        assert(k[0] === 'hurt' ? sec > .25 && sec < .65 : sec > .9 && sec < 1.8, name + ' 長度 ' + sec);
      }
    });
  });
});

function stairsRec(name, floor, ts, extra) {
  var r = { game: 'stairs', type: 'solo', speed: 'normal', name: name, avatar: 'cat', floor: floor, ts: ts };
  Object.keys(extra || {}).forEach(function (k) { r[k] = extra[k]; });
  return r;
}
test('排名：只留最高層數、同層先到的在前、三種速度和單人連線分開', function () {
  var data = { a: stairsRec('小明', 30, 5), b: stairsRec('媽媽', 58, 9), c: stairsRec('小明', 58, 3), d: stairsRec('弟弟', 99, 1, { speed: 'fast' }),
    e: stairsRec('妹妹', 80, 1, { type: 'human', mates: [{ name: '媽媽', avatar: 'aunt', floor: 41 }] }), f: { game: 'mahjong' }, g: stairsRec('', 9, 1), h: { game: 'stairs-config', hurt: 2 } };
  eq(ST.standings(data, 'solo', 'normal').map(function (r) { return r.name + r.floor; }), ['小明58', '媽媽58']);
  eq(ST.standings(data, 'solo', 'fast').map(function (r) { return r.name; }), ['弟弟']);
  eq(ST.standings(data, 'human', 'normal')[0].mates, [{ name: '媽媽', avatar: 'aunt', floor: 41 }]);
  assert(ST.recordId('solo', 'slow', '小明') !== ST.recordId('solo', 'slow', '媽媽'));
  eq(MJ.lbMatchList(data).length, 0, '不影響麻將和大老二的榜');
});

test('最後畫面：存得進雲端、壞資料不會出錯', function () {
  var g = ST.create({ rnd: seeded(5) }); while (!g.over) ST.step(g, 0);
  var rec = ST.normRecord(stairsRec('小明', 12, 1, { snap: g.snap }));
  var back = ST.normRecord(JSON.parse(JSON.stringify(rec)));
  eq(back, rec); assert(rec.snap.plats.length >= 5);
  assert(JSON.stringify(rec).length < 1500, '資料要小');
  eq(ST.normRecord(stairsRec('小明', 12, 1, { snap: { plats: 'x' } })).snap, null);
  assert(ST.normRecord(stairsRec('小明', 12, 1, { snap: { n: 99, x: 'abc', plats: [[1, 2], 5, null] } })).snap);
});

test('破紀錄送上雲端；雲端已經更高就不蓋掉；斷線會補送', function () {
  var a = loadLb(lbState()), id = ST.recordId('solo', 'normal', '主人');
  a.lb.lbPut(id, stairsRec('主人', 20, 1));
  eq(a.cloud.store[id].floor, 20);
  a.cloud.store[id] = stairsRec('主人', 50, 2);
  a.lb.lbPut(id, stairsRec('主人', 30, 3));
  eq(a.cloud.store[id].floor, 50, '不能變低');
  a.cloud.online = false; a.lb.lbPut(id, stairsRec('主人', 70, 4));
  eq(a.cloud.store[id].floor, 50);
  a.cloud.online = true; a.lb.lbFetch(true);
  eq(a.cloud.store[id].floor, 70);
});

test('後台設定：愛心 1～5 顆；補愛心每 10、20、30 層或不補；亂填就用原本的', function () {
  eq([1, 3, 5].map(function (n) { return ST.create({ hearts: n }).players[0].hp; }), [2, 6, 10]);
  eq([undefined, 0, 9, 'x'].map(ST.normHearts), [5, 5, 5, 5]);
  eq([undefined, null, 0, '20', 7].map(ST.normHeal), [10, 10, 0, 20, 10]);
  function heals(heal, hearts) {
    var g = ST.create({ heal: heal, hearts: hearts }), p = g.players[0], at = [];
    p.hp = 1;
    for (var f = 1; f <= 60; f++) { var old = p.hp; ST.land(g, p, { floor: f, x: 0, y: 0, w: 90, type: 'normal' }); if (p.hp > old) at.push(f); }
    return at;
  }
  eq(heals(10, 5), [10, 20, 30, 40, 50, 60]); eq(heals(20, 5), [20, 40, 60]); eq(heals(30, 5), [30, 60]); eq(heals(0, 5), []);
  eq(heals(10, 1), [10], '一顆愛心時最多補到一顆');
});

section('小朋友下樓梯：連線同步');

var SY = require('../stairs-sync.js');
/* 模擬一位房主和三位客人：lag 毫秒延遲、loss 掉包比例、every 幾格送一次 */
function stairsOnline(seed, lag, loss, every, seconds) {
  var R = seeded(seed + 900), h = SY.createHost({ players: 4, rnd: seeded(seed) }), now = 0, q = [], dirs = [0, 0, 0, 0], truth = {}, self = [], got = [0, 0, 0], made = 0;
  var us = [1, 2, 3].map(function (i) { var u = SY.createGuest({ players: 4, rnd: seeded(77) }, i); if (every > 2) u.want = SY.WANT_SLOW; return u; });
  function send(fn) { if (R() >= loss) q.push([now + lag * (0.8 + R() * 0.4), fn]); }
  for (var fr = 1; fr < seconds * 60 && !h.g.over; fr++) {
    now += 1000 / 60;
    for (var i = 0; i < 4; i++) if (R() < 0.05) dirs[i] = Math.floor(R() * 3) - 1;
    q.sort(function (a, b) { return a[0] - b[0]; });
    while (q.length && q[0][0] <= now) q.shift()[1]();
    h.g.players.forEach(function (p) { p.hp = 10; });
    made += SY.hostStep(h, 0, dirs[0], now).length;
    truth[h.tick] = h.g.players.map(function (p) { return [p.x, p.dead]; });
    if (fr % every === 0) { var m = JSON.stringify(SY.hostPacket(h)); us.forEach(function (u) { send(function () { SY.guestPacket(u, JSON.parse(m)); }); }); }
    us.forEach(function (u, k) {
      SY.guestAdvance(u, 1 / 60, dirs[u.me]); got[k] += SY.takeFresh(u).length;
      if (fr % every === 0) { var a = SY.guestInput(u); if (a) send(function () { SY.hostInput(h, u.me, a.k, a.d, now); }); }
      if (u.tick === null) return;
      u.g.players.forEach(function (p, j) { var x = SY.shown(u, j).x; if (x < 14 - 1e-6 || x > u.g.size.w - 14 + 1e-6) fail('客人畫面穿牆'); });
      self.push([u.tick, u.me, u.g.players[u.me].x, u.g.players[u.me].dead]);
    });
  }
  var err = self.filter(function (s) { return s[0] > 60 && truth[s[0]] && !s[3] && !truth[s[0]][s[1]][1]; })
    .map(function (s) { return Math.abs(s[2] - truth[s[0]][s[1]][0]); }).sort(function (a, b) { return a - b; });
  return { h: h, us: us, err: err, made: made, got: got };
}

test('狀態打包再還原：同樣按鍵會走到同樣的位置', function () {
  var g = ST.create({ players: 3, rnd: seeded(4) }); stairsRun(g, [1, -1, 0], 200);
  var k = ST.create({ players: 3, rnd: seeded(8) }), d = JSON.parse(JSON.stringify(SY.pack(g)));
  assert(SY.okState(d, 3)); SY.unpack(k, d);
  stairsRun(g, [1, 0, -1], 40); stairsRun(k, [1, 0, -1], 40);
  g.players.forEach(function (p, i) { assert(Math.abs(p.x - k.players[i].x) < 1 && Math.abs(p.y - k.players[i].y) < 1, '第 ' + i + ' 位跑掉了'); });
});

test('格式不對的資料不會用', function () {
  var d = SY.pack(ST.create({ players: 2 }));
  assert(!SY.okState(d, 3) && !SY.okState(null, 2) && !SY.okState({ t: 1 }, 2));
  d.p[0][0] = 'x'; assert(!SY.okState(d, 2));
  var h = SY.createHost({ players: 2 });
  SY.hostInput(h, 1, 5, '9<a', 0); SY.hostInput(h, 9, 5, '1', 0); SY.hostInput(h, 1, NaN, '1', 0);
  eq(h.inputs[1].stamp, -1e9);
});

test('一般網路（延遲、掉包 5%）：自己的位置跟房主幾乎一樣，不穿牆', function () {
  for (var s = 0; s < 4; s++) {
    var r = stairsOnline(s, 60, 0.05, 2, 30);
    assert(r.err.length > 300 && r.err[Math.floor(r.err.length / 2)] < 1, '中位誤差 ' + r.err[Math.floor(r.err.length / 2)]);
    r.got.forEach(function (n) { assert(n >= r.made * 0.85, '聲音事件掉太多 ' + n + '/' + r.made); });
  }
});

test('走備用線路（慢、送得少）也不會穿牆或卡住', function () {
  for (var s = 0; s < 4; s++) {
    var r = stairsOnline(s, 150, 0.02, 10, 30);
    assert(r.err[Math.floor(r.err.length / 2)] < 4);
    r.us.forEach(function (u) { assert(u.tick >= r.h.tick + 4, '客人的時鐘落後 ' + (u.tick - r.h.tick)); });
  }
});

test('按鍵晚到的回報每一包都有，走備用線路漏掉幾包也對得準時間', function () {
  var h = SY.createHost({ players: 2 }); h.tick = 100;
  SY.hostInput(h, 1, 80, '111', 0);
  eq([SY.hostPacket(h).m[1], SY.hostPacket(h).m[1], SY.hostPacket(h).m[1]], [-20, -20, -20]);
  var u = SY.createGuest({ players: 2 }, 1); u.tick = 80; u.want = SY.WANT_SLOW;
  SY.guestPacket(u, JSON.parse(JSON.stringify(SY.hostPacket(h))));
  eq(u.tick, 80 + SY.WANT_SLOW + 20, '時鐘要往前調');
});

test('房主太久沒收到按鍵就當作放開，不會一直往旁邊衝', function () {
  var h = SY.createHost({ players: 2, rnd: seeded(1) });
  h.tick = 0; SY.hostInput(h, 1, 1, '2', 0);
  SY.hostStep(h, 0, 0, 10); eq(h.g.players[1].dir, 1);
  SY.hostStep(h, 0, 0, 2000); eq(h.g.players[1].dir, 0);
});

test('離線快取有包含下樓梯的檔案，版號全部一致', function () {
  var fs = require('fs'), root = path.join(__dirname, '..');
  var rd = function (f) { return fs.readFileSync(path.join(root, f), 'utf8'); };
  var v = rd('version.txt').trim(), sw = rd('sw.js'), html = rd('index.html');
  ['birds.js', 'dogs.js', 'photos.js', 'stairs.css', 'stairs-engine.js', 'stairs-voice.js', 'stairs-board.js', 'stairs-sync.js', 'stairs-net.js', 'stairs.js'].forEach(function (f) {
    assert(sw.indexOf("'./" + f + "?v=") >= 0, 'sw.js 少了 ' + f);
    assert(sw.indexOf("'./stairs-cries.js?v=") >= 0, 'sw.js 少了叫聲資料');
    assert(html.indexOf(f + '?v=' + (/^(birds|dogs)/.test(f) ? 'a' : v)) >= 0, 'index.html 少了 ' + f);
  });
  assert(sw.indexOf("VERSION = '" + v + "'") >= 0, 'sw.js 版號');
  (html.match(/\?v=\d+-\d+/g) || []).forEach(function (m) { eq(m, '?v=' + v); });
});

section('暗棋');

var BQ = require(path.join(__dirname, '..', 'banqi-engine.js'));
/* 擺一個指定的盤面：{格子:棋子}，紅棋是 0 號玩家、輪到他；翻面朝下的棋寫負數 */
function bqBoard(put, opt) {
  var g = BQ.newGame(0, seeded(1), opt && opt.chain), left = BQ.hiddenCounts([], []);
  g.board = g.board.map(function () { return 0; }); g.up = g.up.map(function () { return 0; }); g.colors = [0, 1]; g.turn = opt && opt.turn || 0;
  Object.keys(put).forEach(function (i) { var p = put[i]; g.board[i] = Math.abs(p); g.up[i] = p > 0 ? 1 : 0; left[Math.abs(p)]--; });
  left.forEach(function (n, p) { while (n-- > 0) g.dead.push(p); });
  return g;
}
var RED = { 兵: 1, 炮: 2, 傌: 3, 俥: 4, 相: 5, 仕: 6, 帥: 7 }, BLK = { 卒: 8, 包: 9, 馬: 10, 車: 11, 象: 12, 士: 13, 將: 14 };

test('發棋：32 顆、紅黑各 16、每種張數正確、全部蓋著', function () {
  var g = BQ.newGame(0, seeded(3)), n = {};
  g.board.forEach(function (p) { n[p] = (n[p] || 0) + 1; });
  eq([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14].map(function (p) { return n[p]; }), [5, 2, 2, 2, 2, 2, 1, 5, 2, 2, 2, 2, 2, 1]);
  assert(BQ.view(g).cells.every(function (p) { return p === BQ.HID; }), '傳出去的盤面不能洩漏');
});
test('大小：49 種相鄰吃子全部照規則', function () {
  var red = '兵炮傌俥相仕帥', blk = '卒包馬車象士將';
  var ok = { 兵: '卒將', 炮: '', 傌: '卒包馬', 俥: '卒包馬車', 相: '卒包馬車象', 仕: '卒包馬車象士', 帥: '包馬車象士將' };
  red.split('').forEach(function (a) { blk.split('').forEach(function (b) {
    var put = {}; put[5] = RED[a]; put[6] = BLK[b];
    eq(BQ.targets(BQ.viewCells(bqBoard(put)), 5).indexOf(6) >= 0, ok[a].indexOf(b) >= 0, a + ' 吃 ' + b);
    put[5] = BLK[blk[red.indexOf(a)]]; put[6] = RED[red[blk.indexOf(b)]]; // 顏色對調也一樣
    eq(BQ.targets(BQ.viewCells(bqBoard(put)), 5).indexOf(6) >= 0, ok[a].indexOf(b) >= 0, '黑方 ' + a + ' 吃 ' + b);
  }); });
});
test('走路：只能上下左右一格，不能繞過棋盤邊、不能走到有棋的格子', function () {
  eq(BQ.targets(BQ.viewCells(bqBoard({ 0: RED.俥, 31: BLK.卒 })), 0).sort(), [1, 4]);
  eq(BQ.targets(BQ.viewCells(bqBoard({ 3: RED.俥, 31: BLK.卒 })), 3).sort(), [2, 7]);
  eq(BQ.targets(BQ.viewCells(bqBoard({ 5: RED.俥, 1: RED.兵, 4: -BLK.卒, 31: BLK.卒 })), 5).sort(), [6, 9]);
});
test('炮：隔剛好一顆才能吃，隔的那顆蓋著也可以，不能吃蓋著的、自己的、隔兩顆的', function () {
  function can(put, t) { return BQ.targets(BQ.viewCells(bqBoard(put)), 0).indexOf(t) >= 0; }
  assert(can({ 0: RED.炮, 4: BLK.卒, 8: BLK.將 }, 8)); assert(can({ 0: RED.炮, 4: -BLK.卒, 28: BLK.將 }, 28), '隔暗棋、遠遠的');
  assert(!can({ 0: RED.炮, 1: BLK.卒 }, 1), '隔壁'); assert(!can({ 0: RED.炮, 8: BLK.卒 }, 8), '中間沒棋');
  assert(!can({ 0: RED.炮, 4: BLK.卒, 8: BLK.卒, 12: BLK.將 }, 12), '隔兩顆'); assert(!can({ 0: RED.炮, 4: BLK.卒, 8: -BLK.將 }, 8), '蓋著的');
  assert(!can({ 0: RED.炮, 4: BLK.卒, 8: RED.兵, 31: BLK.將 }, 8), '自己的'); assert(!can({ 0: RED.炮, 3: RED.兵, 4: BLK.將 }, 4), '不能轉彎');
});
test('第一顆翻到什麼顏色就是什麼顏色；不合規則的動作不會改變盤面', function () {
  for (var s = 1; s < 30; s++) {
    var g = BQ.newGame(s % 2, seeded(s)), me = g.turn; eq(BQ.play(g, me, { a: 0, b: 1 }), false); eq(BQ.play(g, 1 - me, { f: 0 }), false);
    assert(BQ.play(g, me, { f: 9 })); eq(g.colors[me], BQ.colorOf(g.board[9])); eq(g.colors[0] + g.colors[1], 1); eq(g.turn, 1 - me);
    var was = JSON.stringify(g);
    [null, {}, { f: 9 }, { f: -1 }, { f: 32 }, { f: '1x' }, { a: 9, b: 9 }, { a: 9, b: 31 }, { a: 'a', b: 1 }, { stop: 1 }].forEach(function (m) { eq(BQ.play(g, g.turn, m), false, JSON.stringify(m)); });
    eq(JSON.stringify(g), was);
  }
});
test('一般玩法：吃一顆就換人', function () {
  var g = bqBoard({ 0: RED.俥, 1: BLK.卒, 2: BLK.卒, 31: BLK.將 });
  assert(BQ.play(g, 0, { a: 0, b: 1 })); eq([g.run, g.turn], [-1, 1]);
});
test('電腦名字：三國人物、不跟家人混、舊存檔會換名、真人叫媽媽不動', function () {
  eq(MJ.AI_IDENTITIES.map(function (a) { return a.name; }), ['張飛', '關公', '劉備', '趙雲']);
  MJ.AI_IDENTITIES.forEach(function (a) { eq(MJ.normalizeAvatarId(a.avatar), a.avatar); eq(MJ.defaultAvatarForName(a.name), a.avatar); assert(MJ.AVATAR_IDS.indexOf(a.avatar) < 0, '不能出現在選頭像'); });
  var p = MJ.renameOldAI([{ name: '媽媽', isAI: false, avatar: 'cat' }, { name: '媽媽', isAI: true, avatar: 'aunt' }, { name: '弟弟', ai: true }, { name: '小明', isAI: true }]);
  eq(p.map(function (x) { return x.name; }), ['媽媽', '張飛', '關公', '小明']); eq([p[0].avatar, p[1].avatar], ['cat', 'zhangfei']);
  eq(MJ.renameOldAI(null), null);
  eq(MJ.convertedAIIdentity([{ name: '張飛' }, { name: '關公' }, { name: '老婆' }, { name: '劉備' }], 2, 1).name, '趙雲');
});
test('暗棋：舊的連吃存檔改成一般玩法', function () {
  var g = bqBoard({ 0: RED.俥, 1: BLK.卒, 2: BLK.馬, 8: RED.帥, 31: BLK.將 }, { chain: true });
  assert(BQ.play(g, 0, { a: 0, b: 1 })); eq(g.run, 1);
  BQ.plain(g); eq([g.chain, g.run, g.turn], [false, -1, 1]); eq(BQ.play(g, 0, { a: 1, b: 2 }), false);
});
test('連吃：同一顆可以接著吃、可以停手，不能換別顆、不能翻棋、不能只走路', function () {
  var put = { 0: RED.俥, 1: BLK.卒, 2: BLK.馬, 8: RED.帥, 12: BLK.士, 20: -BLK.卒, 31: BLK.將 }, g = bqBoard(put, { chain: true });
  assert(BQ.play(g, 0, { a: 0, b: 1 })); eq([g.run, g.turn], [1, 0]);
  [{ a: 8, b: 12 }, { f: 20 }, { a: 1, b: 0 }, { a: 1, b: 5 }].forEach(function (m) { eq(BQ.play(g, 0, m), false, JSON.stringify(m)); });
  eq(BQ.play(g, 1, { stop: 1 }), false, '別人不能幫我停手');
  assert(BQ.play(g, 0, { a: 1, b: 2 })); eq([g.run, g.turn], [-1, 1], '沒得吃了自動換人');
  g = bqBoard(put, { chain: true }); BQ.play(g, 0, { a: 0, b: 1 }); assert(BQ.play(g, 0, { stop: 1 })); eq([g.run, g.turn], [-1, 1]);
  g = bqBoard({ 0: RED.炮, 1: RED.兵, 2: BLK.將, 3: BLK.士, 6: BLK.卒, 10: BLK.卒, 31: BLK.車 }, { chain: true });
  assert(BQ.play(g, 0, { a: 0, b: 2 })); assert(BQ.play(g, 0, { a: 2, b: 10 }), '炮連吃也要隔一顆');
});
test('輸贏：吃光、不能動、認輸；50 步沒翻沒吃和局', function () {
  var g = bqBoard({ 0: RED.俥, 1: BLK.卒 }, { chain: true }); BQ.play(g, 0, { a: 0, b: 1 }); eq(g.over, { winner: 0, why: 'all' }); eq(BQ.play(g, 1, { a: 1, b: 0 }), false);
  g = bqBoard({ 5: RED.俥, 0: BLK.卒, 1: RED.相 }); BQ.play(g, 0, { a: 5, b: 4 }); eq(g.over, { winner: 0, why: 'stuck' });
  g = bqBoard({ 5: RED.俥, 0: BLK.卒, 1: RED.相, 31: -RED.兵 }); BQ.play(g, 0, { a: 5, b: 4 }); eq(g.over, null, '還能翻棋就不算');
  g = bqBoard({ 0: RED.俥, 31: BLK.車 }); for (var i = 0; i < 50; i++) { eq(g.over, null); assert(BQ.play(g, i % 2, i % 2 ? (i % 4 === 1 ? { a: 31, b: 30 } : { a: 30, b: 31 }) : (i % 4 === 0 ? { a: 0, b: 1 } : { a: 1, b: 0 }))); }
  eq(g.over, { winner: -1, why: 'quiet' });
  g = BQ.newGame(0, seeded(1)); BQ.resign(g, 0); eq(g.over.winner, 1);
});
test('隨便亂下 600 局：棋子不會多不會少，一定會結束，畫面資料永遠不洩漏暗棋', function () {
  for (var n = 0; n < 600; n++) {
    var r = seeded(n + 1), g = BQ.newGame(n % 2, r, n % 4 > 1), steps = 0;
    while (!g.over) {
      var v = BQ.view(g), ms = [];
      v.cells.forEach(function (p, i) { if (p === BQ.HID) { if (v.run < 0) ms.push({ f: i }); } else eq(p, g.board[i]); if (g.board[i] && !g.up[i]) eq(p, BQ.HID); });
      if (v.run >= 0) { BQ.capsFrom(v.cells, v.run).forEach(function (b) { ms.push({ a: v.run, b: b }); }); assert(ms.length); ms.push({ stop: 1 }); }
      else if (v.colors) BQ.allMoves(v.cells, v.colors[v.turn]).forEach(function (m) { ms.push({ a: m[0], b: m[1] }); });
      assert(ms.length, '輪到的人沒有動作卻沒結束'); assert(BQ.play(g, g.turn, ms[Math.floor(r() * ms.length)])); assert(++steps < 3000);
      eq(g.board.filter(Boolean).length + g.dead.length, 32);
      eq(BQ.hiddenCounts(BQ.viewCells(g), g.dead).reduce(function (a, b) { return a + b; }), BQ.viewCells(g).filter(function (p) { return p === BQ.HID; }).length);
    }
  }
});
test('電腦：不偷看（暗棋換掉，決定一樣）', function () {
  for (var n = 1; n < 12; n++) {
    var r = seeded(n), g = BQ.newGame(0, r); for (var i = 0; i < 14 && !g.over; i++) { var v = BQ.view(g), m = BQ.choose(v, g.turn, { depth: 1, ms: 1e6, rng: r }); BQ.play(g, g.turn, m); }
    var a = BQ.choose(BQ.view(g), g.turn, { depth: 2, ms: 1e6, rng: seeded(5) }), h = [];
    g.board.forEach(function (p, i) { if (p && !g.up[i]) h.push(i); });
    var first = g.board[h[0]]; h.forEach(function (i, k) { g.board[i] = k + 1 < h.length ? g.board[h[k + 1]] : first; });
    eq(BQ.choose(BQ.view(g), g.turn, { depth: 2, ms: 1e6, rng: seeded(5) }), a);
  }
});
test('電腦：會吃、會逃、會連吃、不送棋', function () {
  function ai(put, opt) { return BQ.choose(BQ.view(bqBoard(put, opt)), 0, { depth: 4, ms: 1e6 }); }
  eq(ai({ 5: RED.俥, 6: BLK.車, 31: BLK.卒, 28: BLK.卒 }), { a: 5, b: 6 }, '白吃一台車');
  var m = ai({ 0: RED.仕, 1: BLK.將, 31: BLK.卒, 20: RED.兵 }); eq(m.a, 0, '仕被將盯上要跑'); assert(m.b === 4);
  m = ai({ 5: RED.俥, 6: BLK.卒, 7: BLK.士, 30: BLK.卒, 24: RED.兵 }); assert(m.b !== 6, '吃卒會被士吃掉，不划算');
  var g = bqBoard({ 0: RED.俥, 1: BLK.卒, 2: BLK.馬, 3: BLK.包, 31: BLK.將, 28: RED.兵 }, { chain: true }), eaten = 0;
  while (g.turn === 0) { assert(BQ.play(g, 0, BQ.choose(BQ.view(g), 0, { depth: 3, ms: 1e6 }))); eaten++; }
  eq(eaten, 3, '三顆都要連吃');
});
test('電腦：厲害的 6 局裡至少贏「看到就吃」5 局（兩種玩法）', function () {
  var win = 0;
  for (var n = 0; n < 6; n++) {
    var r = seeded(n + 50), g = BQ.newGame(n % 2, r, n % 2 === 1);
    while (!g.over) {
      var v = BQ.view(g), m;
      if (g.turn === 0) m = BQ.choose(v, 0, { level: 'hard', depth: 4, ms: 1e6, rng: r });
      else {
        var ms = v.colors ? BQ.allMoves(v.cells, v.colors[1]).filter(function (x) { return v.run < 0 || x[0] === v.run; }) : [], caps = ms.filter(function (x) { return v.cells[x[1]]; }).sort(function (a, b) { return BQ.rankOf(v.cells[b[1]]) - BQ.rankOf(v.cells[a[1]]); });
        var fl = v.cells.map(function (p, i) { return p === BQ.HID ? i : -1; }).filter(function (i) { return i >= 0; });
        m = caps.length ? { a: caps[0][0], b: caps[0][1] } : fl.length && r() < 0.6 || !ms.length ? { f: fl[Math.floor(r() * fl.length)] } : (function (x) { return { a: x[0], b: x[1] }; })(ms[Math.floor(r() * ms.length)]);
      }
      assert(BQ.play(g, g.turn, m), JSON.stringify(m));
    }
    if (g.over.winner === 0) win++;
  }
  assert(win >= 5, '只贏 ' + win + ' 局');
});
test('暗棋：檔案都有掛上，卡片在麻將棋牌那一類，離線快取有包含', function () {
  var html = read('index.html'), sw = read('sw.js');
  ['banqi.css', 'banqi-engine.js', 'banqi-net.js', 'banqi.js'].forEach(function (f) { assert(html.indexOf(f + '?v=') > 0 && sw.indexOf("'./" + f + "?v=") > 0, f); });
  var at = ['data-group="card"', 'btn-enter-big2', 'btn-enter-banqi', 'data-group="pic"'].map(function (x) { return html.indexOf(x); });
  assert(at[0] > 0); eq(at.slice().sort(function (a, b) { return a - b; }), at);
});

section('傳情畫意');

var DW = require(path.join(__dirname, '..', 'draw-engine.js')), DWW = require(path.join(__dirname, '..', 'draw-words.js'));
function dwInk(n) { return [[0, 1, DW.enc([[n * 7 % 999, 10], [500, n * 13 % 999]])]]; }
test('傳情畫意：3～8 人，每本先畫後猜、最後一棒是猜、同一個人不會拿到同一本兩次', function () {
  for (var n = 3; n <= 8; n++) {
    var st = DW.steps(n), i, b; eq(DW.kind(0), 'draw'); eq(DW.kind(st - 1), 'guess');
    for (b = 0; b < n; b++) {
      var who = []; for (i = 0; i < st; i++) { who.push(DW.playerOf(n, i, b)); eq(DW.bookOf(n, i, who[i]), b); }
      eq(new Set(who).size, st); eq(who[0] === b, n % 2 === 0); // 雙數先畫自己的，單數不會拿到自己的
    }
    for (i = 0; i < st; i++) { var hold = []; for (b = 0; b < n; b++) hold.push(DW.bookOf(n, i, b)); eq(new Set(hold).size, n); }
  }
});
test('畫圖遊戲擲骰子抓位：點數不重複、大的在前、每種順序機會一樣、壞資料擋掉', function () {
  var DE = require(path.join(__dirname, '..', 'draw-engine.js')), SE = require(path.join(__dirname, '..', 'sketch-engine.js')), rng = seeded(5), seen = {}, k, n;
  eq(SE.roll, DE.roll);
  for (n = 3; n <= 8; n++) for (k = 0; k < 300; k++) {
    var r = DE.roll(n, rng), sum = r.dice.map(function (d) { return d[0] + d[1]; });
    eq(r.order.slice().sort().join(), Array.from({ length: n }, function (_, i) { return i; }).join()); assert(DE.goodDice(r.dice, n), JSON.stringify(r.dice));
    assert(sum.every(function (s, i) { return !i || s < sum[i - 1]; }), '點數要由大到小、不重複');
  }
  for (k = 0; k < 6000; k++) { var o = DE.roll(3, rng).order.join(''); seen[o] = (seen[o] || 0) + 1; }
  eq(Object.keys(seen).length, 6); Object.keys(seen).forEach(function (o) { assert(seen[o] > 850 && seen[o] < 1150, o + ' ' + seen[o]); });
  assert(!DE.goodDice([[1, 7], [1, 1], [1, 2]], 3) && !DE.goodDice([[1, 2]], 3) && !DE.goodDice(null, 3) && !DE.goodDice([['1', 2], [1, 1], [2, 2]].map(function (x) { return x.slice(0, 1); }), 3));
});
test('傳情畫意：從選題目玩到翻完，內容接得起來', function () {
  for (var n = 3; n <= 8; n++) {
    var g = DW.newGame(n, 'normal', DW.deal(n, DWW, [], seeded(n))), i, turns = 0;
    for (i = 0; i < n; i++) { assert(!DW.advance(g)); assert(DW.pick(g, i, i % 3)); } assert(DW.advance(g));
    while (g.phase === 'play') {
      var step = g.step;
      for (i = 0; i < n; i++) {
        var b = DW.bookOf(n, step, i), p = DW.prompt(b, step, DW.word(g, b), function (x, s) { return g.pages[x][s]; });
        if (!step) eq(p.t, g.choices[b][b % 3]); else if (DW.kind(step) === 'guess') eq(p.d, dwInk(b * 10 + step - 1)); else eq(p.t, '猜' + b + '-' + (step - 1));
        assert(DW.submit(g, i, DW.kind(step) === 'draw' ? { step: step, v: 1, d: dwInk(b * 10 + step) } : { step: step, v: 1, t: '猜' + b + '-' + step }));
      }
      assert(DW.advance(g));
    }
    eq(g.phase, 'show'); for (var pos = g.pos; pos; pos = DW.turn(pos, 1, n)) turns++; eq(turns, n * (DW.steps(n) + 1)); eq(DW.turn([0, 0], -1, n), null);
  }
});
test('傳情畫意：沒交的往前找、重送和晚到的不會蓋掉、拿回來再改', function () {
  var g = DW.newGame(4, 'x', DW.deal(4, DWW)), get = function (x, s) { return g.pages[x][s]; }, i; eq(g.time, 'normal');
  for (i = 0; i < 4; i++) DW.skip(g, i); DW.advance(g);
  assert(DW.submit(g, 0, { step: 0, v: 5, d: dwInk(1) })); assert(!DW.submit(g, 0, { step: 0, v: 5, d: dwInk(2) })); assert(!DW.submit(g, 0, { step: 1, v: 9, t: 'x' }));
  assert(DW.reopen(g, 0, 0)); assert(!DW.submit(g, 0, { step: 0, v: 5, d: dwInk(1) }), '拿回來後，舊的那份不能再算'); assert(DW.submit(g, 0, { step: 0, v: 6, d: dwInk(3) }));
  for (i = 1; i < 4; i++) DW.skip(g, i); DW.advance(g);
  eq(DW.prompt(0, 1, '甲', get).d, dwInk(3)); eq(DW.prompt(1, 1, '甲', get), null);
  for (i = 0; i < 4; i++) DW.submit(g, i, { step: 1, v: 1, t: '  ' }); DW.advance(g); eq(DW.prompt(0, 2, '甲', get), { from: -1, t: '甲' });
  assert(!DW.submit(g, -1, { step: 2, v: 1, d: dwInk(1) })); assert(!DW.submit(g, 9, { step: 2, v: 1, d: dwInk(1) }));
});
test('傳情畫意：自己出題', function () {
  var g = DW.newGame(3, 'normal', DW.deal(3, DWW));
  assert(!DW.own(g, 0, '  ')); assert(!DW.own(g, 5, '甲')); assert(DW.own(g, 0, ' 阿公 打瞌睡 ')); eq(DW.word(g, 0), '阿公 打瞌睡'); eq(g.picks[0], 3);
  assert(DW.own(g, 0, '換一個')); eq(g.choices[0].length, 4); eq(DW.word(g, 0), '換一個'); DW.pick(g, 1, 2); eq(DW.word(g, 1), g.choices[1][2]);
  DW.skip(g, 2); assert(DW.advance(g)); assert(!DW.own(g, 0, '太晚了')); eq(DW.prompt(0, 0, DW.word(g, 0), function () {}).t, '換一個');
});
test('傳情畫意：計分，投票多數決、平手看字、當事人不能投、還沒翻到的不算', function () {
  var g = DW.newGame(4, 'free', [['貓', 'x', 'y'], ['狗', 'x', 'y'], ['鳥', 'x', 'y'], ['魚', 'x', 'y']]), i; for (i = 0; i < 4; i++) DW.pick(g, i, 0); DW.advance(g);
  var said = [['貓！', '豬', '鳥', '魚'], ['貓', '牛', '鳥', '海']]; // said[第幾次猜][本子]
  while (g.phase === 'play') { for (i = 0; i < 4; i++) { var b = DW.bookOf(4, g.step, i); assert(DW.submit(g, i, DW.kind(g.step) === 'draw' ? { step: g.step, v: 1, d: b === 3 && !g.step ? [[8, 0, '0000']] : dwInk(1) } : { step: g.step, v: 1, t: said[(g.step - 1) / 2][b] })); } DW.advance(g); }
  eq(DW.scores(g), [0, 0, 0, 0]); eq(DW.judge(g, 0, 0), null); eq(DW.judge(g, 3, 1), null, '沒有圖的不算'); eq(DW.judge(g, 0, 1).by, [0, 1]); assert(DW.judge(g, 0, 1).ok); assert(!DW.judge(g, 1, 1).ok);
  assert(!DW.vote(g, 2, 0, 1, -1), '還沒翻到'); g.pos = [0, 2]; eq(DW.scores(g), [1, 1, 0, 0]);
  assert(!DW.vote(g, 0, 0, 1, 1) && !DW.vote(g, 1, 0, 1, 1), '畫的、猜的不能投'); assert(!DW.vote(g, 2, 0, 1, 5) && !DW.vote(g, -1, 0, 1, 1));
  assert(DW.vote(g, 2, 0, 1, -1)); eq(DW.scores(g), [0, 0, 0, 0]); assert(DW.vote(g, 3, 0, 1, 1)); eq(DW.scores(g), [1, 1, 0, 0], '平手看字'); assert(DW.vote(g, 2, 0, 1, 1)); eq(DW.judge(g, 0, 1).yes, 2);
  g.phase = 'over'; eq(DW.scores(g).reduce(function (a, b) { return a + b; }), 8); // 貓×2、鳥×2 對，其他錯
});
test('傳情畫意：圖壓縮後形狀不變、太大會縮小、壞資料擋掉', function () {
  var pts = [], i; for (i = 0; i <= 300; i++) pts.push([500 + 400 * Math.cos(i / 48), 500 + 400 * Math.sin(i / 48)]);
  var t = DW.dec(DW.enc(DW.thin(pts, 1.5))); assert(t.length < 90 && t.length > 15, t.length);
  t.forEach(function (p) { var r = Math.hypot(p[0] - 500, p[1] - 500); assert(Math.abs(r - 400) < 3, r); }); eq(DW.dec(DW.enc([[0, 999], [35, 36]])), [[0, 999], [35, 36]]);
  var r = seeded(3), big = []; for (i = 0; i < 400; i++) { var l = []; for (var k = 0; k < 90; k++) l.push([r() * 999, r() * 999]); big.push([1, 0, DW.enc(l)]); }
  var pk = DW.pack(big); assert(DW.inkSize(pk) <= DW.INK_MAX && pk.length && DW.goodInk(pk)); eq(DW.pack([[0, 0, '0000'], [-1, 0, ''], [1, 0, '1111']]), [[1, 0, '1111']]);
  [null, {}, 'x', [[0, 0, '']], [[9, 0, '0000']], [[0, 3, '0000']], [[0, 0, '000']], [[0, 0, 'zzzz']], [['0"', 0, '0000']], [[0, 0, '<a>1']]].forEach(function (x) { assert(!DW.goodInk(x), JSON.stringify(x)); });
  assert(!DW.hasInk([[DW.ERASE, 1, '0000']]), '只用橡皮擦不算有畫'); eq(DW.cleanText('  聖誕\n 老人\u200b '), '聖誕 老人'); eq(DW.cleanText('一二三四五六七八九十一二三四五六七八').length, 16);
});
test('傳情畫意：題庫沒有重複、不會太長；發題不重複、避開最近玩過的', function () {
  eq(new Set(DWW).size, DWW.length); assert(DWW.length >= 600, '綜合至少 600 題：' + DWW.length); DWW.forEach(function (w) { assert(Array.from(w).length <= 8, w); });
  var used = DWW.slice(0, 150), d = [].concat.apply([], DW.deal(8, DWW, used)); eq(new Set(d).size, 24); d.forEach(function (w) { assert(used.indexOf(w) < 0); }); eq([].concat.apply([], DW.deal(8, DWW, DWW)).length, 24);
});
test('傳情畫意：存一局、分數和遊戲裡一樣、壞資料擋掉、累計排名', function () {
  for (var n = 3; n <= 8; n++) {
    var who = Array.from({ length: n }, function (_, i) { return { name: '人' + i, avatar: 'a' }; }), g = DW.newGame(n, 'x', DW.deal(n, DWW)), i, k = 0; for (i = 0; i < n; i++) DW.pick(g, i, 0); DW.advance(g);
    while (g.phase === 'play') { for (i = 0; i < n; i++) { if ((i * 7 + g.step * 3) % 5 === 4) DW.skip(g, i); else { var b = DW.bookOf(n, g.step, i), get = function (x, s) { return g.pages[x][s]; }, q = DW.prompt(b, g.step - 1, DW.word(g, b), get); DW.submit(g, i, DW.kind(g.step) === 'draw' ? { v: 1, step: g.step, d: dwInk(++k) } : { v: 1, step: g.step, t: k++ % 2 && q && q.t ? q.t : '亂猜' + k }); } } DW.advance(g); }
    g.phase = 'vote'; var allPics = DW.pics(g), t1 = allPics[0], t2 = allPics.filter(function (x) { return x.by !== t1.by; })[0];
    for (i = 0; i < n; i++) DW.award(g, i, i === t1.by ? t2.id : t1.id); DW.advance(g); eq(g.phase, 'vote2');
    for (i = 0; i < n; i++) DW.award(g, i, i === t2.by ? t1.id : t2.id); DW.advance(g); eq(g.phase, 'over');
    var r = JSON.parse(JSON.stringify(DW.record(g, who, 9))), m = DW.normGame(r); eq(m.score, DW.scores(g), n + ' 人存檔分數含兩獎'); eq([r.fun[t1.by], r.art[t2.by]], [n - 1, n - 1]); eq([m.funPics[0].b, m.artPics[0].b], [t1.b, t2.b], '存檔記得得獎圖'); eq(m.books.map(function (b) { return b.w; }), g.picks.map(function (_, b) { return DW.word(g, b); }));
    m.books.forEach(function (bk, b) { bk.pages.forEach(function (p, s) { var o = g.pages[b][s]; eq(p.k, o.skip ? 'x' : o.d ? 'd' : 't'); eq(p.by, DW.playerOf(n, s, b)); if (p.k === 't') eq(p.t, o.t); if (p.k === 'd') eq(p.task, DW.prompt(b, s, DW.word(g, b), function (x, y) { return g.pages[x][y]; }).t); }); });
    var st = DW.standings([m, m]); eq(st.length, n); eq(st.reduce(function (a, x) { return a + x.pts; }, 0), 2 * m.score.reduce(function (a, x) { return a + x; }, 0)); eq(st.reduce(function (a, x) { return a + x.hits - x.got; }, 0), 0); st.forEach(function (x) { eq(x.games, 2); assert(x.hits <= x.tries && x.got <= x.asked); });
  }
  [null, {}, { ts: 1, players: [1, 2, 3], books: [1, 2, 3] }, Object.assign({}, r, { books: [] }), Object.assign({}, r, { ts: 'x' }), Object.assign({}, r, { books: r.books.map(function (b) { return { w: b.w, p: [] }; }) })].forEach(function (x) { eq(DW.normGame(x), null); });
  r.books[0].p[0] = { x: 1 }; r.books[0].p[1] = { t: '編的', ok: 1 }; eq(DW.normGame(r).books[0].pages[1].ok, 0, '沒有圖的不能有分'); r.players[0].name = '__proto__'; eq(DW.standings([DW.normGame(r)]).length, 8);
  g = DW.newGame(3, 'x', DW.deal(3, DWW)); eq(DW.record(g, who, 1), null, '都沒畫不存');
});
test('傳情畫意：檔案都有掛上，離線快取有包含', function () {
  var html = read('index.html'), sw = read('sw.js');
  ['draw.css', 'draw-words.js', 'draw-engine.js', 'draw-net.js', 'draw.js', 'draw-board.js'].forEach(function (f) { assert(html.indexOf(f + '?v=') > 0 && sw.indexOf("'./" + f + "?v=") > 0, f); });
});

section('超級猜一猜');

var SK = require(path.join(__dirname, '..', 'sketch-engine.js'));
test('超級猜一猜：3～8 人從選題目玩到看完，畫的人給分才算', function () {
  for (var n = 3; n <= 8; n++) {
    var g = SK.newGame(n, 'normal', SK.deal(n, DWW, [], seeded(n))), i, at, want = [], cards = 0; for (i = 0; i < n; i++) want.push(0);
    for (i = 0; i < n; i++) { assert(!SK.advance(g)); assert(i ? SK.pick(g, i, i % 3) : SK.own(g, 0, '阿公')); } assert(SK.advance(g)); eq(g.phase, 'draw');
    for (i = 0; i < n; i++) assert(SK.submit(g, i, { v: 1, d: dwInk(i) })); assert(SK.advance(g));
    while (g.phase !== 'vote') {
      at = g.at; eq(g.phase, 'guess'); assert(!SK.guess(g, at, '偷猜'), '畫的人不能猜');
      for (i = 0; i < n; i++) if (i !== at) { assert(!SK.advance(g)); assert(SK.guess(g, i, i % 2 ? SK.word(g, at) + '！' : '亂猜')); assert(!SK.guess(g, i, '改答案'), '只能猜一次'); }
      assert(SK.advance(g)); eq(g.phase, 'judge'); eq(SK.scores(g), want, '公布前不加分'); eq(g.marks[at], g.marks[at].map(function (_, k) { return k !== at && k % 2 ? 1 : 0; }), '一樣的先勾好');
      assert(!SK.next(g)); var m = g.marks[at].map(function (_, k) { return (k + at) % 3 ? 1 : 0; }); assert(!SK.judge(g, (at + 1) % n, m), '別人不能評分'); assert(SK.judge(g, at, m)); eq(g.marks[at][at], 0, '畫的人不得分');
      var hit = 0; m.forEach(function (x, k) { if (k !== at) { want[k] += x; hit += x; } }); want[at] += hit === n - 1 ? 2 : hit ? 0 : -1; eq(SK.scores(g), want); cards++; assert(SK.next(g));
    }
    eq(cards, n); eq(g.phase, 'vote'); eq(SK.scores(g), want); assert(!SK.vote(g, 0, 0), '不能投自己'); assert(!SK.vote(g, 0, n)); assert(!SK.vote(g, 0, 0.5));
    for (i = 0; i < n; i++) { assert(!SK.advance(g)); assert(SK.vote(g, i, i ? 0 : 1)); assert(SK.vote(g, i, i === 2 ? 1 : 2), '同階段可以改票'); assert(SK.vote(g, i, i ? 0 : 1), '改回來'); } eq(SK.funny(g)[0], n - 1, '計票只算最後一票'); assert(!SK.vote(g, 0, 0), '改投自己也被擋');
    assert(SK.advance(g)); eq(g.phase, 'vote2', '投完最好笑換畫得最好'); assert(!SK.vote(g, 1, 1), '畫得最好也不能投自己');
    for (i = 0; i < n; i++) assert(SK.vote(g, i, i === 1 ? 2 : 1)); eq(SK.art(g)[1], n - 1);
    assert(SK.advance(g)); eq(g.phase, 'over'); want[0]++; want[1]++; eq(SK.scores(g), want, '兩獎各 +1');
  }
  eq(SK.newGame(2, 'x', []), null); eq(SK.newGame(9, 'x', []), null);
});
test('超級猜一猜：全對畫的人加分、全錯扣分、有對有錯不變、沒猜的不算', function () {
  eq(SK.artist([null, '甲', '乙', '丙'], [0, 1, 1, 1]), 2); eq(SK.artist([null, '甲', '乙', '丙'], [0, 0, 0, 0]), -1); eq(SK.artist([null, '甲', '乙', '丙'], [0, 1, 0, 1]), 0);
  eq(SK.artist([null, '甲', '', '丙'], [0, 1, 0, 1]), 2); eq(SK.artist([null, '甲', '', ''], [0, 0, 0, 0]), -1); eq(SK.artist([null, '', '', ''], [0, 0, 0, 0]), 0); eq(SK.artist([null, null, null], [0, 0, 0]), 0);
});
test('超級猜一猜：沒畫、沒猜、沒評分都不會卡住，晚到的不算', function () {
  var g = SK.newGame(3, 'x', SK.deal(3, DWW)), i; eq(g.time, 'normal'); for (i = 0; i < 3; i++) SK.skip(g, i); SK.advance(g);
  assert(SK.submit(g, 0, { v: 5, d: dwInk(1) })); assert(!SK.submit(g, 0, { v: 5, d: dwInk(2) })); assert(SK.reopen(g, 0)); assert(!SK.submit(g, 0, { v: 5, d: dwInk(1) })); assert(SK.submit(g, 0, { v: 6, d: dwInk(3) }));
  assert(SK.submit(g, 1, { v: 1, d: [[8, 0, '0000']] })); assert(SK.submit(g, 2, { v: 1, d: dwInk(4) })); assert(!SK.submit(g, 7, { v: 1, d: dwInk(1) })); assert(SK.advance(g));
  SK.guess(g, 1, SK.word(g, 0)); SK.skip(g, 2); SK.advance(g); eq(g.phase, 'judge'); assert(!SK.judge(g, 0, [1])); SK.skip(g, 0); eq(g.phase, 'reveal'); eq(SK.scores(g), [2, 1, 0], '沒評分就照勾好的');
  SK.next(g); eq(g.phase + g.at, 'reveal1', '沒畫到的直接公布'); SK.next(g); eq(g.phase + g.at, 'guess2'); SK.guess(g, 0, '  '); SK.skip(g, 1); SK.advance(g); eq(g.phase, 'reveal', '都沒人猜不用評分'); SK.next(g); eq(g.phase, 'vote'); assert(!SK.next(g)); assert(!SK.vote(g, 0, 1), '沒畫的不能投'); assert(SK.vote(g, 0, 2)); assert(SK.vote(g, 1, 0)); SK.skip(g, 2); eq(g.votes, [2, 0, -1]); SK.advance(g); eq(g.phase, 'vote2'); assert(!SK.vote(g, 2, 1), '畫得最好沒畫的也不能投'); SK.vote(g, 0, 2); SK.vote(g, 1, 0); SK.skip(g, 2); SK.advance(g); eq(g.phase, 'over'); eq(SK.scores(g), [4, 1, 2], '兩獎同票都算、同一人可雙得');
  g = SK.newGame(3, 'x', SK.deal(3, DWW)); for (i = 0; i < 3; i++) SK.skip(g, i); SK.advance(g); for (i = 0; i < 3; i++) SK.submit(g, i, { v: 1, d: dwInk(i) }); SK.advance(g); SK.skip(g, 1); SK.guess(g, 2, '貓'); SK.advance(g); SK.judge(g, 0, [1, 1, 1]); eq(SK.scores(g), [2, 0, 1], '沒猜的不能給分');
});
test('超級猜一猜：存一局、壞資料擋掉、累計排名', function () {
  var who = [{ name: '阿公', avatar: 'a' }, { name: '阿嬤', avatar: 'b' }, { name: '爸爸', avatar: 'c' }], g = SK.newGame(3, 'x', SK.deal(3, DWW)), i;
  for (i = 0; i < 3; i++) SK.pick(g, i, 0); SK.advance(g); SK.submit(g, 0, { v: 1, d: dwInk(1) }); SK.submit(g, 1, { v: 1, d: dwInk(2) }); SK.skip(g, 2); SK.advance(g);
  SK.guess(g, 1, '甲'); SK.guess(g, 2, '乙'); SK.advance(g); SK.judge(g, 0, [0, 1, 0]); SK.next(g); SK.guess(g, 0, '丙'); SK.skip(g, 2); SK.advance(g); SK.judge(g, 1, [1, 0, 0]); SK.next(g); SK.next(g); eq(g.phase, 'vote'); SK.vote(g, 0, 1); SK.skip(g, 1); SK.vote(g, 2, 1); SK.advance(g); eq(g.phase, 'vote2'); SK.vote(g, 0, 1); SK.vote(g, 1, 0); SK.vote(g, 2, 0); SK.advance(g); eq(g.phase, 'over');
  var r = JSON.parse(JSON.stringify(SK.record(g, who, 5))), n = SK.normGame(r); eq(n.score, SK.scores(g)); eq(n.items.map(function (x) { return x.pic; }), [1, 1, 0]); eq(n.items[0].g, ['', '甲', '乙']);
  var s = SK.standings([n, n]); eq(s.map(function (x) { return [x.name, x.rank, x.pts, x.hits, x.tries, x.games, x.got, x.asked]; }).sort(), [['爸爸', 3, 0, 0, 2, 2, 0, 0], ['阿公', 2, 4, 2, 2, 2, 2, 4], ['阿嬤', 1, 8, 2, 2, 2, 2, 2]].sort());
  [null, {}, { ts: 1, players: [1, 2, 3], items: [1, 2, 3] }, Object.assign({}, r, { items: [] }), Object.assign({}, r, { ts: 'x' })].forEach(function (x) { eq(SK.normGame(x), null); });
  eq(n.items.map(function (x) { return [x.v, x.best, x.a, x.artBest]; }), [[0, 0, 2, 1], [2, 1, 1, 0], [0, 0, 0, 0]]); eq(s.filter(function (x) { return x.name === '阿嬤'; })[0].fun, 2); eq(s.filter(function (x) { return x.name === '阿公'; })[0].art, 2);
  r.items[0].v = 'x'; r.items[1].v = 99; eq(SK.normGame(r).items.map(function (x) { return x.best; }), [0, 0, 0], '壞掉的票數不算');
  r.items[0].m = [1, 1, 1]; r.items[0].g[2] = ''; eq(SK.normGame(r).items[0].m, [0, 1, 0], '畫的人、沒猜的不能有分'); r.players[0].name = '__proto__'; eq(SK.standings([SK.normGame(r)]).length, 3);
  g = SK.newGame(3, 'x', SK.deal(3, DWW)); eq(SK.record(g, who, 1), null, '都沒畫不存');
});
test('超級猜一猜：主題題庫夠用、家人的題目優先、只有一張圖不投票', function () {
  var T = require(path.join(__dirname, '..', 'sketch-words.js')); eq(Object.keys(T), ['all', 'animal', 'food', 'toon', 'idiom', 'taiwan', 'transport', 'jobs', 'sports', 'festival', 'weird', 'home']);
  var least = { animal: 450, food: 500, toon: 450, idiom: 180, taiwan: 100, transport: 320, jobs: 100, sports: 100, festival: 100, weird: 100, home: 120 };
  Object.keys(least).forEach(function (k) { var l = T[k].words; eq(new Set(l).size, l.length, k); assert(l.length >= least[k], k + ' 至少 ' + least[k] + ' 題，只有 ' + l.length); assert(T[k].name && T[k].hint, k + ' 要有名字和提示'); l.forEach(function (x) { assert(Array.from(x).length <= 8, x); }); });
  [[], ['甲'], ['甲', '乙', '丙', '丁', T.home.words[40]], Array.from({ length: 40 }, function (_, i) { return '題' + i; })].forEach(function (own) { for (var n = 3; n <= 8; n++) {
    var d = SK.dealOwn(n, T.home.words, own, T.home.words.slice(0, 30)), all = [].concat.apply([], d); eq(d.length, n); d.forEach(function (x) { eq(x.length, 3); }); eq(new Set(all).size, n * 3, '不重複');
    eq(all.filter(function (x) { return own.indexOf(x) >= 0; }).length, Math.min(own.length, n * 3)); if (own.length >= n) d.forEach(function (x) { assert(own.indexOf(x[0]) >= 0); });
  } });
  var d = SK.dealOwn(3, T.home.words, ['甲', '乙', '丙', '丁'], ['甲']); assert([].concat.apply([], d).indexOf('甲') < 0, '剛玩過的先不要');
  eq(SK.normWords({ b: { t: '乙', ts: 2 }, a: { t: ' 甲 ', ts: 1 }, c: { t: '乙', ts: 3 }, d: null, e: { t: 5 }, f: { t: '' } }).map(function (x) { return x.id + x.t; }), ['a甲', 'b乙']); eq(SK.normWords(null), []); eq(SK.normWords('x'), []);
  var g = SK.newGame(3, 'x', SK.deal(3, DWW)), i; for (i = 0; i < 3; i++) SK.skip(g, i); SK.advance(g); SK.submit(g, 0, { v: 1, d: dwInk(1) }); SK.skip(g, 1); SK.skip(g, 2); SK.advance(g); SK.skip(g, 1); SK.skip(g, 2); SK.advance(g); SK.next(g); SK.next(g); SK.next(g); eq(g.phase, 'over');
});
test('兩獎與字數：textLen 空格不算、傳情投圖不能投自己/skip 圖不列、同票並列、同一作者多圖同票只 +1、雙得', function () {
  eq(DW.textLen('珍珠 奶茶'), 4); eq(DW.textLen('Hello Kitty'), 10); eq(DW.textLen('  '), 0); eq(DW.textLen(null), 0); eq(SK.textLen('阿公<b>的題目'), 8);
  var g = DW.newGame(4, 'free', [['貓', 'x', 'y'], ['狗', 'x', 'y'], ['鳥', 'x', 'y'], ['魚', 'x', 'y']]), i;
  for (i = 0; i < 4; i++) DW.pick(g, i, 0); DW.advance(g);
  while (g.phase === 'play') { for (i = 0; i < 4; i++) { var b = DW.bookOf(4, g.step, i); if (i === 3 && DW.kind(g.step) === 'draw') DW.skip(g, i); else DW.submit(g, i, DW.kind(g.step) === 'draw' ? { step: g.step, v: 1, d: dwInk(1) } : { step: g.step, v: 1, t: '猜' }); } DW.advance(g); }
  eq(g.phase, 'show'); eq([0, 1, 2, 3].map(function (x) { return DW.drew(g, x); }), [true, true, true, false], '沒畫的人分得出來'); eq(DW.drawnCount(g), 3);
  var pics = DW.pics(g), by = function (a) { return pics.filter(function (x) { return x.by === a; }); };
  assert(pics.length === 6 && !by(3).length, 'skip 的圖不列：' + pics.length);
  assert(pics.every(function (x) { return x.id === x.b + '-' + x.s && x.t; }), '每張圖有 id 和題目');
  g.phase = 'vote'; assert(!DW.award(g, 0, by(0)[0].id), '不能投自己的圖'); assert(!DW.award(g, 0, '9-9'), '不存在的圖不能投'); assert(!DW.award(g, 0, 1), '投人編號不算');
  assert(DW.award(g, 0, by(1)[0].id)); assert(DW.award(g, 0, by(2)[0].id), '同階段可以改票'); assert(DW.award(g, 0, by(1)[0].id), '改回來'); assert(!DW.award(g, 0, by(0)[0].id), '改投自己圖也被擋');
  DW.award(g, 1, by(0)[0].id); DW.award(g, 2, by(0)[0].id); DW.skip(g, 3);
  eq(DW.funnyPics(g).map(function (x) { return [x.id, x.v]; }), [[by(0)[0].id, 2]], '最好笑最高票圖');
  eq(DW.funny(g), [2, 0, 0, 0]); assert(DW.advance(g)); eq(g.phase, 'vote2');
  DW.award(g, 0, by(1)[0].id); DW.award(g, 1, by(0)[0].id); DW.award(g, 2, by(1)[0].id); DW.award(g, 3, by(0)[0].id);
  eq(DW.art(g), [2, 2, 0, 0], '同票並列'); assert(DW.advance(g)); eq(g.phase, 'over');
  var sc = DW.scores(g); eq(sc[0] >= 2 && sc[1] >= 2, true, '同一人可雙得（另有猜對分）');
  var who = [0, 1, 2, 3].map(function (x) { return { name: '人' + x, avatar: 'a' }; });
  var m = DW.normGame(JSON.parse(JSON.stringify(DW.record(g, who, 3)))); eq(m.score, sc, '存檔還原分數含兩獎'); eq([m.fun, m.art], [[2, 0, 0, 0], [2, 2, 0, 0]]);
  eq(m.funPics.map(function (x) { return x.by; }), [0]); eq(m.artPics.map(function (x) { return x.by; }).sort(), [0, 1]);
  // 同一作者兩張圖同票最高：只 +1 一次
  var g2 = DW.newGame(4, 'free', [['貓', 'x', 'y'], ['狗', 'x', 'y'], ['鳥', 'x', 'y'], ['魚', 'x', 'y']]);
  for (i = 0; i < 4; i++) DW.pick(g2, i, 0); DW.advance(g2);
  while (g2.phase === 'play') { for (i = 0; i < 4; i++) DW.submit(g2, i, DW.kind(g2.step) === 'draw' ? { step: g2.step, v: 1, d: dwInk(1) } : { step: g2.step, v: 1, t: '猜' }); DW.advance(g2); }
  var p2 = DW.pics(g2), a0 = p2.filter(function (x) { return x.by === 0; });
  eq(a0.length, 2); g2.phase = 'vote';
  DW.award(g2, 1, a0[0].id); DW.award(g2, 2, a0[1].id); DW.award(g2, 3, p2.filter(function (x) { return x.by === 1; })[0].id); DW.award(g2, 0, p2.filter(function (x) { return x.by === 2; })[0].id);
  eq(DW.funnyPics(g2).length, 4, '四張各 1 票同票'); DW.advance(g2);
  for (i = 0; i < 4; i++) DW.skip(g2, i); DW.advance(g2); eq(g2.phase, 'over');
  var before = DW.scores(g2); g2.funVotes = [null, null, null, null]; eq(DW.scores(g2).map(function (x, k) { return before[k] - x; }), [1, 1, 1, 0], '同一作者多圖同票只 +1');
  var m2 = DW.normGame(JSON.parse(JSON.stringify(DW.record(Object.assign(g2, { funVotes: [p2.filter(function (x) { return x.by === 2; })[0].id, a0[0].id, a0[1].id, p2.filter(function (x) { return x.by === 1; })[0].id] }), who, 4))));
  eq(m2.score, before, '存檔還原同一作者多圖同票只 +1');
  eq(DW.seconds('normal', 'vote', 0), 45); eq(DW.seconds('slow', 'vote2', 0), 90); eq(SK.seconds('normal', 'vote2'), 45);
});
test('畫圖遊戲發題：題目快抽完只回收最舊的、連玩多局不提早重複、題庫太小不出現 undefined', function () {
  var T = require(path.join(__dirname, '..', 'sketch-words.js')), i, g, used, flat;
  // 合成 180 題：4 人每局 12 個選項，15 局全不重複，第 16 局只回收最舊的 12 題
  var pool = Array.from({ length: 180 }, function (_, x) { return '題' + x; });
  used = []; var first = null;
  for (g = 0; g < 15; g++) { flat = [].concat.apply([], DW.deal(4, pool, used, seeded(100 + g))); eq(new Set(flat).size, 12); flat.forEach(function (w) { assert(used.indexOf(w) < 0, '第 ' + (g + 1) + ' 局重複 ' + w); }); if (!g) first = flat.slice(); used = used.concat(flat); }
  flat = [].concat.apply([], DW.deal(4, pool, used, seeded(200))); eq(flat.slice().sort(), first.slice().sort(), '第 16 局只回收最舊 12 題');
  // 真實動物題庫：6 人連玩 10 局（180 個選項）不重複；4 人玩到抽完才回收最舊
  used = [];
  for (g = 0; g < 10; g++) { flat = [].concat.apply([], DW.deal(6, T.animal.words, used, seeded(300 + g))); eq(new Set(flat).size, 18); flat.forEach(function (w) { assert(used.indexOf(w) < 0, '動物第 ' + (g + 1) + ' 局重複 ' + w); }); used = used.concat(flat); }
  // 常玩四類大題庫：動物/交通 4 人與 6 人連玩多局不提早重複
  [['animal', 4, 30], ['animal', 6, 20], ['transport', 4, 20], ['transport', 6, 15]].forEach(function (cfg) {
    used = [];
    for (g = 0; g < cfg[2]; g++) { flat = [].concat.apply([], DW.deal(cfg[1], T[cfg[0]].words, used, seeded(400 + g))); eq(new Set(flat).size, cfg[1] * 3); flat.forEach(function (w) { assert(used.indexOf(w) < 0, cfg[0] + ' ' + cfg[1] + '人第 ' + (g + 1) + ' 局重複 ' + w); }); used = used.concat(flat); }
  });
  // used 裡有不在目前題庫的舊題：跳過，只回收在題庫裡最舊的
  var small = ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛'];
  flat = [].concat.apply([], DW.deal(2, small, ['不在題庫', '甲', '乙', '丙', '丁', '戊', '己'], seeded(7)));
  eq(flat.slice().sort(), ['庚', '辛', '甲', '乙', '丙', '丁'].sort(), '先用沒玩過的，再回收最舊');
  // 題庫比需要還小：每人還是 3 個、沒有 undefined（重複無可避免）
  flat = [].concat.apply([], DW.deal(4, ['甲', '乙'], ['甲', '乙'], seeded(8))); eq(flat.length, 12); flat.forEach(function (w) { assert(w === '甲' || w === '乙', '不出現 undefined'); });
  eq(DW.deal(3, [], [], seeded(9)), [[], [], []], '空題庫不出現 undefined');
  // 防重複記憶上限 1000（app.js roomPages remember）
  assert(read('app.js').indexOf('.slice(-1000)') > 0, 'remember 上限要 1000');
});
test('超級猜一猜：檔案都有掛上，離線快取有包含', function () {
  var html = read('index.html'), sw = read('sw.js');
  ['sketch.css', 'sketch-words.js', 'sketch-engine.js', 'sketch-net.js', 'sketch.js', 'sketch-board.js'].forEach(function (f) { assert(html.indexOf(f + '?v=') > 0 && sw.indexOf("'./" + f + "?v=") > 0, f); });
});

section('大老二：開場抓位');

test('抓位：人、輸贏跟著走，觀戰的人繼續看同一個人，電腦代號不重複', function () {
  for (var n = 0; n < 200; n++) {
    var seats = ['a', 'b', 'x', 'y'].map(function (id, i) {
      return { clientId: i > 1 ? 'ai-seat-' + i : id, name: id, ai: i > 1, money: i * 10 };
    });
    var specs = [0, 1, 2, 3].map(function (w) { return { clientId: 's' + w, watch: w, sees: seats[w].name }; });
    var r = B2.drawSeats(seats, specs, MJ.shuffleOrder(Math.random, 4));
    eq(r.seats.map(function (s) { return s.name; }).sort(), ['a', 'b', 'x', 'y']);
    r.seats.forEach(function (s) { eq(s.money, ['a', 'b', 'x', 'y'].indexOf(s.name) * 10); });
    r.specs.forEach(function (x) { eq(r.seats[x.watch].name, x.sees); });
    eq(new Set(r.seats.map(function (s) { return s.clientId; })).size, 4);
  }
});

test('抓位：每個人坐到四個位子的機會差不多', function () {
  var hit = [0, 0, 0, 0];
  for (var n = 0; n < 8000; n++) hit[MJ.shuffleOrder(Math.random, 4).indexOf(0)]++;
  hit.forEach(function (h) { assert(h > 1500 && h < 2500, hit.join()); });
});

/* ============================================================
   舊 iPad（iPadOS 14）
   ============================================================ */
test('舊 iPad：old-ipad.css 有跟著最新的樣式重新產生', function () {
  var fs = require('fs'), root = path.join(__dirname, '..'), r = require('../tools/make-old-ipad.js')();
  var now = function (f) { return fs.readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g, '\n'); };
  assert(now('old-ipad.css') === r.css && now('old-ipad.js') === r.js, '改過樣式要重跑：node tools/make-old-ipad.js');
  assert(!/[;{]\s*(inset|aspect-ratio|translate):|:has\(|\ddvh/.test(r.css), '還有舊 Safari 不認得的寫法');
});
test('舊 iPad：頁面會換樣式、離線快取有收', function () {
  var fs = require('fs'), root = path.join(__dirname, '..'), html = fs.readFileSync(path.join(root, 'index.html'), 'utf8'), sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8'), v = fs.readFileSync(path.join(root, 'version.txt'), 'utf8').trim();
  ['old-ipad.css', 'old-ipad.js'].forEach(function (f) { assert(html.indexOf(f + '?v=' + v) > 0 && sw.indexOf("'./" + f + "?v=") > 0, f); });
});

/* ---------- 吹牛骰子 ---------- */
var BL = require(path.join(__dirname, '..', 'bluff-engine.js'));
function blGame(dice, turn) { var g = BL.newGame(dice.length, 5); g.dice = dice; g.left = dice.map(function (d) { return d.length; }); g.turn = turn || 0; return g; }
test('吹牛：只能越喊越大，1 點百搭', function () {
  var g = blGame([[1, 3, 3], [2, 4, 1], [6, 6, 5]]); eq(BL.count(g.dice, 3), 4); eq(BL.count(g.dice, 6), 4);
  assert(!BL.legal(g, 2, 1) && !BL.legal(g, 2, 7) && !BL.legal(g, 0, 3)); BL.bid(g, 0, 2, 4);
  assert(!BL.legal(g, 2, 4) && !BL.legal(g, 2, 3) && !BL.legal(g, 1, 6)); assert(BL.legal(g, 2, 5) && BL.legal(g, 3, 2)); eq(g.turn, 1);
});
test('吹牛：不夠算抓到，剛好算抓錯，輸的人少一顆先喊', function () {
  [[5, 0, true], [4, 1, false]].forEach(function (x) {
    var g = blGame([[1, 3, 3], [2, 4, 1], [6, 6, 5]]); BL.bid(g, 0, x[0], 3); BL.call(g, 1);
    eq(g.show.count, 4); eq(!!g.show.hit, x[2]); eq(g.show.loser, x[1]); eq(g.left[x[1]], 2); BL.next(g); eq(g.turn, x[1]); eq(g.dice[x[1]].length, 2);
  });
});
test('吹牛：沒骰子就出局，剩一個人就贏；喊的階段不會公開骰子', function () {
  var g = blGame([[2], [3, 3], [4]]); assert(BL.view(g).dice == null); BL.bid(g, 0, 3, 5); BL.call(g, 1); eq(g.left[0], 0); BL.next(g); eq(g.turn, 1); eq(BL.secret(g, 1)[2], null); assert(BL.secret(g, 0).slice(1).every(Boolean), '出局的人看得到全部');
  g.dice = [[], [3, 3], [4]]; BL.bid(g, 1, 1, 4); BL.call(g, 2); eq(g.left[2], 0); BL.next(g); eq(g.winner, 1);
});
test('吹牛：2～8 人電腦對打都玩得完', function () {
  for (var n = 2; n <= 8; n++) for (var k = 0; k < 5; k++) {
    var g = BL.newGame(n, k % 2 ? 3 : 5), s = 0; while (g.phase !== 'over' && s++ < 5000) { if (g.phase === 'show') { BL.next(g); continue; } var p = g.turn, t = BL.think(BL.view(g), g.dice[p], p, ['easy', 'normal', 'hard'][k % 3]); if (t.call) BL.call(g, p); else { assert(BL.legal(g, t.q, t.f), '電腦喊錯'); BL.bid(g, p, t.q, t.f); } }
    assert(g.phase === 'over' && BL.alive(g) === 1, n + ' 人沒玩完');
  }
});
test('吹牛：新檔都接進網頁、離線清單和舊 iPad', function () {
  var rd = function (f) { return fs.readFileSync(path.join(__dirname, '..', f), 'utf8'); }, html = rd('index.html'), sw = rd('sw.js');
  ['bluff.css', 'bluff-engine.js', 'bluff-net.js', 'bluff.js', 'bluff-board.js'].forEach(function (f) { assert(html.indexOf(f + '?v=') > 0 && sw.indexOf("'./" + f + "?v=") > 0, f); }); assert(rd('old-ipad.css').indexOf('.bl-seat') > 0);
});

/* ---------- 十一點半 ---------- */
var EV = require(path.join(__dirname, '..', 'eleven-engine.js'));
function evHand() { return [].slice.call(arguments).map(function (x) { return x - 1; }); }
test('十一點半：點數、牌型和倍數', function () {
  var top = evHand(1, 10, 13), five = evHand(1, 2, 3, 11, 12); eq(EV.points(top), 23); eq(EV.kind(top), 'top'); eq(EV.kind(five), 'five'); eq(EV.kind(evHand(2, 10)), 'bust');
  eq(EV.outcome(top, evHand(9)), 2); eq(EV.outcome(five, top), 3); eq(EV.outcome(evHand(9), evHand(9)), -1); eq(EV.outcome(evHand(10), evHand(9)), 1); eq(EV.outcome(evHand(10, 2), evHand(10, 3)), -1); eq(EV.outcome(evHand(3), evHand(10, 3)), 1); eq(EV.outcome(top, five), -1);
});
test('十一點半：電腦對打都玩得完，牌不重複，籌碼對', function () {
  for (var i = 0; i < 2000; i++) {
    var n = 2 + i % 5, m = [], s = 0; for (var j = 0; j < n; j++) m.push(j % 3 ? 1000 : 30); var g = EV.newGame(m, i % n); for (j = 0; j < n; j++) if (j !== g.dealer) assert(EV.bet(g, j, EV.aiBet(g, j)), '押不了'); assert(EV.deal(g));
    while (g.phase === 'play' && s++ < 90) { var p = g.turn; if (EV.think(g, p)) { EV.hit(g, p); assert(EV.view(g).pend === p && EV.secret(g, (p + 1) % n).c === -1); EV.open(g, p); } else EV.stand(g, p); }
    eq(g.phase, 'over'); eq(new Set(g.deck.concat.apply(g.deck, g.hands)).size, 52); g.results.forEach(function (r, k) { if (k !== g.dealer) eq(r.chips, r.times * g.bets[k]); assert(g.money[k] >= 0); });
  }
});
test('十一點半：新檔都接進網頁、離線清單和舊 iPad', function () {
  var rd = function (f) { return fs.readFileSync(path.join(__dirname, '..', f), 'utf8'); }, html = rd('index.html'), sw = rd('sw.js');
  ['eleven.css', 'eleven-engine.js', 'eleven-net.js', 'eleven-peek.js', 'poker-cards.js', 'eleven.js'].forEach(function (f) { assert(html.indexOf(f + '?v=') > 0 && sw.indexOf("'./" + f + "?v=") > 0, f); }); assert(rd('old-ipad.css').indexOf('.ev-seat') > 0);
  'shdc'.split('').forEach(function (s) { for (var i = 1; i < 14; i++) ['', 'big-'].forEach(function (b) { assert(fs.existsSync(path.join(__dirname, '..', 'cards', b + s + ('0' + i).slice(-2) + '.webp')), s + i); }); });
});

/* ---------- 砰砰大作戰 ---------- */
test('砰砰大作戰：三種難度電腦對打都分得出結果，炸彈和人不會跑出地圖', function () {
  var BB = require(path.join(__dirname, '..', 'bang-engine.js'));
  ['easy', 'normal', 'hard'].forEach(function (lv) {
    for (var i = 0; i < 6; i++) { var g = BB.create(lv, null, true), n = 0; while (!g.over && n++ < 60 * 400) { BB.step(g, {}, 1 / 60); g.events = []; }
      assert(g.over, lv + ' 沒打完'); g.players.forEach(function (p) { assert(p.x >= 0 && p.y >= 0 && p.x < BB.W && p.y < BB.H, lv + ' 跑出地圖'); }); }
  });
});
test('砰砰大作戰：新檔都接進網頁、離線清單和舊 iPad，大廳音樂不會跟它的音樂一起響', function () {
  var rd = function (f) { return fs.readFileSync(path.join(__dirname, '..', f), 'utf8'); }, html = rd('index.html'), sw = rd('sw.js');
  ['bang.css', 'bang-engine.js', 'bang-draw.js', 'bang-music.js', 'bang-sync.js', 'bang-net.js', 'bang.js'].forEach(function (f) { assert(html.indexOf(f + '?v=') > 0 && sw.indexOf("'./" + f + "?v=") > 0, f); });
  assert(rd('old-ipad.css').indexOf('#bg-stick') > 0); assert(rd('sound.js').indexOf("state.screen === 'bang'") > 0); assert(rd('app.js').indexOf("'tale', 'bang']") > 0); assert(rd('hall.js').indexOf("state.screen === 'bang' ? 'hall'") > 0);
});

/* 模擬一位房主、三位客人：lag 毫秒延遲、loss 掉包、every 幾格送一次。大家亂走亂放炸彈，量自己看到的位置差多少 */
var BY = require('../bang-sync.js');
function bangOnline(seed, lag, loss, every, secs) {
  var BB = require('../bang-engine.js'), R = seeded(seed + 900), h = BY.createHost('easy', 4, 4, seeded(seed)), now = 0, q = [], truth = {}, seen = [], made = 0, got = [0, 0, 0], D = Object.keys(BB.DIRS), mind = [{}, {}, {}, {}];
  var us = [1, 2, 3].map(function (i) { var u = BY.createGuest(4, i); if (every > 3) { u.want = BY.WANT_SLOW; u.slow = true; } return u; });
  function send(f) { if (R() >= loss) q.push([now + lag * (0.8 + R() * 0.4), f]); }
  function key(m) { if (!(m.t-- > 0)) { m.t = 6 + Math.floor(R() * 10); m.d = R() < 0.1 ? null : D[Math.floor(R() * 4)]; m.d2 = R() < 0.4 ? D[Math.floor(R() * 4)] : null; return { d: m.d, d2: m.d2, bomb: R() < 0.12 }; } return { d: m.d, d2: m.d2 }; }
  for (var fr = 1; fr < secs * 60; fr++) {
    now += 1000 / 60; q.sort(function (a, b) { return a[0] - b[0]; }); while (q.length && q[0][0] <= now) q.shift()[1]();
    h.g.players.forEach(function (p) { p.shield = false; p.safe = 1; });
    made += BY.hostStep(h, 0, key(mind[0]), now).filter(function (e) { return e.t === 'boom'; }).length;
    truth[h.tick] = h.g.players.map(function (p) { return [p.x, p.y, p.frozen > 0 || p.thaw > 0 || !!p.curse]; });
    if (fr % every === 0) { var m = JSON.stringify(BY.hostPacket(h)); us.forEach(function (u) { send(function () { assert(BY.guestPacket(u, JSON.parse(m)), '封包不合格'); }); }); }
    us.forEach(function (u, k) {
      BY.guestAdvance(u, 1 / 60, key(mind[u.me])); got[k] += BY.takeFresh(u).filter(function (e) { return e.t === 'boom'; }).length;
      if (fr % every === 0) { var a = BY.guestInput(u); if (a) send(function () { BY.hostInput(h, u.me, a.k, a.d, now); }); }
      if (u.tick > 60) { var p = u.g.players[u.me]; seen.push([u.tick, u.me, p.x, p.y]); }
    });
  }
  var err = seen.filter(function (s) { return truth[s[0]] && !truth[s[0]][s[1]][2]; }).map(function (s) { var t = truth[s[0]][s[1]]; return Math.abs(s[2] - t[0]) + Math.abs(s[3] - t[1]); }).sort(function (a, b) { return a - b; });
  return { p95: err[Math.floor(err.length * 0.95)], n: err.length, made: made, got: got };
}
test('砰砰連線：一般網路（延遲、掉包 5%）自己的位置跟房主一樣，爆炸聲不漏不重複', function () {
  for (var i = 0; i < 4; i++) { var r = bangOnline(i, 60, 0.05, 3, 25); assert(r.n > 2000 && r.p95 < 0.1, '誤差 ' + r.p95); r.got.forEach(function (n) { assert(Math.abs(n - r.made) <= 3, '爆炸聲 ' + n + '/' + r.made); }); }
});
test('砰砰連線：備用線路（慢、送得少）也不會跑掉', function () {
  for (var i = 0; i < 4; i++) { var r = bangOnline(i, 150, 0.02, 12, 25); assert(r.p95 < 0.6, '誤差 ' + r.p95); }
});
test('砰砰連線：狀態打包再還原一樣；格式不對、亂按的資料不會用', function () {
  var BB = require('../bang-engine.js'), g = BB.create('hard', seeded(5), true), k = BB.create('easy', seeded(6)); while (g.time < 30 && !g.over) { BB.step(g, {}, 1 / 60); g.events = []; }
  var d = JSON.parse(JSON.stringify(BY.pack(g))); assert(BY.okState(d, 4)); BY.unpack(k, d); eq(k.g, g.g); eq(k.items, g.items); eq(k.bombs.length, g.bombs.length);
  assert(!BY.okState(d, 3) && !BY.okState(null, 4) && !BY.okState({ t: 1 }, 4)); d.p[0][0] = 99; assert(!BY.okState(d, 4)); d.p[0][0] = '<b>'; assert(!BY.okState(d, 4));
  var h = BY.createHost('easy', 2, 3); assert(!BY.hostInput(h, 1, 5, '9<a', 0) && !BY.hostInput(h, 9, 5, 'A', 0) && !BY.hostInput(h, 1, NaN, 'A', 0) && BY.hostInput(h, 1, 5, 'AB', 0)); eq(h.g.players.map(function (p) { return p.ai; }), [false, false, true]);
});
test('砰砰連線：晚到的炸彈鍵會補放，同一下重複送也只放一顆', function () {
  var h = BY.createHost('easy', 2, 2, seeded(1)), i; for (i = 0; i < 200; i++) BY.hostStep(h, 0, {}, 0);
  var s = 'A'.repeat(5) + BY.enc({ bomb: true }) + 'A'.repeat(5); BY.hostInput(h, 1, h.tick - 2, s, 0); BY.hostStep(h, 0, {}, 0); eq(h.g.bombs.length, 1);
  h.g.players[1].bombs = 5; h.g.players[1].x = 5; h.g.players[1].y = 1; h.g.g = h.g.g.map(function (c) { return c === 2 ? 0 : c; }); BY.hostInput(h, 1, h.tick - 3, s, 0); for (i = 0; i < 5; i++) BY.hostStep(h, 0, {}, 0); eq(h.g.bombs.length, 1);
});

/* ---------- 誰是臥底 ---------- */
var SPY = require(path.join(__dirname, '..', 'spy-engine.js')), SPW = require(path.join(__dirname, '..', 'spy-words.js'));
function spyGame(n, spy) { var g = SPY.newGame(n, ['甲', '乙']); g.spy = spy; return g; }
function spyRound(g, votes) { while (g.phase === 'talk') SPY.said(g, SPY.speaker(g)); votes.forEach(function (to, p) { if (to >= 0) assert(SPY.vote(g, p, to), p + '投' + to); }); SPY.close(g); }
test('臥底：抓到臥底每人 1 分，撐到最後臥底 3 分', function () {
  var g = spyGame(4, 2); spyRound(g, [2, 2, 0, 2]); assert(g.show.out === 2 && g.show.spy); SPY.next(g); eq(g.phase, 'guess', '抓到先進猜詞'); assert(SPY.guessTimeout(g)); eq(g.winner, 'people'); eq(SPY.points(g), [1, 1, 0, 1]);
  g = spyGame(4, 2); spyRound(g, [1, 0, 0, 0]); SPY.next(g); eq(g.phase, 'talk', '剩 3 個還沒完'); spyRound(g, [-1, 3, 3, 1]); SPY.next(g); eq(g.winner, 'spy'); eq(SPY.points(g), [0, 0, 3, 0]);
  g = spyGame(5, 4); spyRound(g, [1, 0, 0, 0, 0]); SPY.next(g); eq(g.winner, ''); spyRound(g, [-1, 2, 1, 1, 1]); SPY.next(g); eq(g.winner, 'spy', '5 人剩 3 個');
});
test('臥底：同票的人再講、重投一次，再同票沒人出局', function () {
  var g = spyGame(4, 0); spyRound(g, [1, 0, 0, 1]); eq(g.show.tie, [0, 1]); eq(g.show.out, -1); SPY.next(g); eq(g.order, [0, 1]); assert(g.again && g.round === 1);
  SPY.said(g, 0); SPY.said(g, 1); assert(!SPY.vote(g, 2, 3), '只能投同票的人'); assert(!SPY.vote(g, 0, 0), '不能投自己'); spyRound(g, [1, 0, 0, 1]); SPY.next(g); eq(SPY.living(g).length, 4); eq(g.round, 2); assert(!g.again);
  spyRound(g, [-1, -1, -1, -1]); eq(g.show.out, -1); SPY.next(g); eq(g.round, 3);
});
test('臥底：結束前看不到詞和臥底；出局的人不能投票', function () {
  var g = spyGame(5, 0), v = SPY.view(g), all = []; assert(!('words' in v) && !('spy' in v) && !('votes' in v)); g.phase = 'vote'; SPY.vote(g, 1, 2); assert(JSON.stringify(SPY.view(g)).indexOf('votes') < 0); eq(SPY.view(g).done, [0, 1, 0, 0, 0]);
  for (var i = 0; i < 5; i++) all.push(SPY.word(g, i)); eq(all.filter(function (w) { return w === all[0]; }).length, 1);
  g = spyGame(5, 0); spyRound(g, [3, 3, 3, 0, 3]); SPY.next(g); while (g.phase === 'talk') { assert(SPY.speaker(g) !== 3); SPY.said(g, SPY.speaker(g)); } assert(!SPY.vote(g, 3, 0) && !SPY.vote(g, 0, 3));
});
test('臥底：題庫沒有重複、字數剛好，抽題先抽沒玩過的', function () {
  var seen = {}; assert(SPW.all.pairs.length >= 180); SPW.all.pairs.forEach(function (p) { assert(p.length === 2 && p[0] !== p[1] && p.every(function (w) { return w && w === SPY.normWord(w); }), p.join()); var k = SPY.key(p); assert(!seen[k], k); seen[k] = 1; });
  eq(SPY.pick([['a', 'b'], ['c', 'd']], ['a/b']), ['c', 'd']); eq(SPY.pick([['a', 'b'], ['c', 'd']], ['c/d', 'a/b']), ['c', 'd']);
  eq(SPY.normPairs({ x: { a: ' 甲 ', b: '乙', by: '阿公', ts: 1 }, y: { a: '甲', b: '甲' }, z: null, w: { a: 5 } }).map(function (p) { return [p.a, p.b, p.by]; }), [['甲', '乙', '阿公']]);
});
test('臥底：排行榜的分數和次數', function () {
  var who = ['a', 'b', 'c', 'd'].map(function (n) { return { name: n, avatar: 'cat' }; }), g = spyGame(4, 2); eq(SPY.record(g, who, 1), null, '沒玩完不記'); spyRound(g, [2, 2, 0, 2]); SPY.next(g); SPY.guessTimeout(g); var a = SPY.record(g, who, 1);
  g = spyGame(4, 0); spyRound(g, [1, 0, 1, 1]); SPY.next(g); spyRound(g, [2, -1, 0, 2]); SPY.next(g); var b = SPY.record(g, who, 2);
  eq(SPY.standings([a, b].map(SPY.normRecord)).map(function (r) { return [r.rank, r.name, r.points, r.games, r.hits, r.spies, r.spyWins]; }), [[1, 'a', 4, 2, 1, 1, 1], [2, 'b', 1, 2, 2, 0, 0], [2, 'd', 1, 2, 1, 0, 0], [4, 'c', 0, 2, 1, 1, 0]]);
  eq(SPY.normRecord({ ts: 1, ps: [{ n: 'x' }] }), null); eq(SPY.normRecord({ ts: 'x', ps: 5 }), null);
});
function spyCaught(people, spyWord, spy) { var g = SPY.newGame(5, [people, spyWord]); g.words = [people, spyWord]; g.spy = spy == null ? 2 : spy; spyRound(g, g.alive.map(function (_, i) { return i === g.spy ? 0 : g.spy; })); SPY.next(g); eq(g.phase, 'guess'); return g; }
test('臥底猜詞：完全一致、包含判定、猜自己詞、空白、超時', function () {
  var g = spyCaught('冰箱', '冰櫃'); assert(!SPY.guessWord(g, 0, '冰箱'), '只有臥底能猜'); assert(SPY.guessWord(g, 2, ' 冰箱！')); eq([g.phase, g.winner, SPY.points(g)], ['over', 'spy', [0, 0, 3, 0, 0]]);
  g = spyCaught('冰箱', '冰櫃'); SPY.guessWord(g, 2, '電冰箱'); eq([g.guess.result, g.winner], ['right', 'spy'], '包含判定');
  g = spyCaught('電冰箱', '冰櫃'); SPY.guessWord(g, 2, '冰箱'); eq(g.guess.result, 'right', '反過來包含也算');
  g = spyCaught('冰箱', '冰櫃'); SPY.guessWord(g, 2, '冰櫃'); eq([g.guess.result, g.winner, SPY.points(g)], ['wrong', 'people', [1, 1, 0, 1, 1]], '猜自己詞');
  g = spyCaught('冰箱', '冰櫃'); SPY.guessWord(g, 2, '  '); eq(g.guess.result, 'wrong', '空白');
  g = spyCaught('冰箱', '冰櫃'); assert(SPY.guessTimeout(g)); eq([g.guess.result, g.winner], ['timeout', 'people']);
  g = spyCaught('機車', '腳踏車'); SPY.guessWord(g, 2, '車'); eq(g.phase, 'judge', '一個字不算包含判定，進認定');
});
test('臥底猜詞：接近答案進認定，通過/不通過/同票/沒人投、只投一次、view 不洩漏', function () {
  var g = spyCaught('機車', '腳踏車'); SPY.guessWord(g, 2, '摩托車'); eq(g.phase, 'judge');
  var v = SPY.view(g); eq(v.guess.text, '摩托車'); assert(!('words' in v) && !('spy' in v) && !('judge' in v.guess), '認定中不給兩詞、不給投什麼'); eq(v.guess.judgeDone, [0, 0, 0, 0, 0]);
  assert(!SPY.judgeVote(g, 2, 1), '臥底不能認定'); assert(SPY.judgeVote(g, 0, 1)); assert(!SPY.judgeVote(g, 0, 0), '只能投一次');
  eq(SPY.view(g).guess.judgeDone, [1, 0, 0, 0, 0], '只顯示誰投好');
  SPY.judgeVote(g, 1, 1); SPY.judgeVote(g, 3, 0); SPY.judgeClose(g); eq([g.guess.result, g.winner, SPY.points(g)], ['pass', 'spy', [0, 0, 3, 0, 0]]);
  eq(SPY.view(g).guess.judge, [1, 1, -1, 0, -1], '結算才公布認定票');
  g = spyCaught('機車', '腳踏車'); SPY.guessWord(g, 2, '摩托車'); SPY.judgeVote(g, 0, 0); SPY.judgeVote(g, 1, 0); SPY.judgeVote(g, 3, 1); SPY.judgeClose(g); eq([g.guess.result, g.winner], ['fail', 'people']);
  g = spyCaught('機車', '腳踏車'); SPY.guessWord(g, 2, '摩托車'); SPY.judgeVote(g, 0, 1); SPY.judgeVote(g, 1, 0); SPY.judgeClose(g); eq(g.guess.result, 'fail', '同票不通過');
  g = spyCaught('機車', '腳踏車'); SPY.guessWord(g, 2, '摩托車'); SPY.judgeClose(g); eq(g.guess.result, 'fail', '沒人投不通過');
  g = spyCaught('冰箱', '冰櫃'); eq(SPY.view(g).guess, { text: null, result: '' }, '猜詞中不給猜的內容');
});
test('臥底：新檔都接進網頁、離線清單和舊 iPad', function () {
  var rd = function (f) { return fs.readFileSync(path.join(__dirname, '..', f), 'utf8'); }, html = rd('index.html'), sw = rd('sw.js');
  ['spy.css', 'spy-words.js', 'spy-engine.js', 'spy-net.js', 'spy.js', 'spy-board.js'].forEach(function (f) { assert(html.indexOf(f + '?v=') > 0 && sw.indexOf("'./" + f + "?v=") > 0, f); }); assert(rd('old-ipad.css').indexOf('.sp-seat') > 0);
});

/* ---------- 爆炸貓 ---------- */
var BM = require(path.join(__dirname, '..', 'boom-engine.js'));
function bmGame(hands, deck) { var g = BM.newGame(hands.length); g.hands = hands; g.deck = deck; g.turn = 0; return g; }
test('爆炸貓：整副 56 張、每人 7 加 1 張拆除、炸彈是人數減 1', function () {
  eq(BM.KINDS.reduce(function (a, k) { return a + BM.CARDS[k][1]; }, 0), 56);
  for (var n = 2; n < 6; n++) { var g = BM.newGame(n); assert(g.hands.every(function (h) { return h.length === 8 && h.indexOf('defuse') >= 0 && h.indexOf('bomb') < 0; })); eq(BM.count(g.deck, 'bomb'), n - 1); eq(g.deck.length, 46 - 7 * n + (n - 1) + (n === 2 ? 2 : 6 - n)); }
});
test('爆炸貓：跳過、攻擊和攻擊疊加', function () {
  var g = bmGame([['skip', 'attack'], ['attack', 'skip'], ['cat1']], ['cat2', 'cat2', 'cat2', 'bomb', 'bomb']);
  assert(!BM.play(g, 1, ['skip']), '還沒輪到'); BM.play(g, 0, ['attack']); BM.close(g); eq([g.turn, g.left], [1, 2]);
  BM.play(g, 1, ['skip']); BM.close(g); eq([g.turn, g.left], [1, 1]); g.left = 2; BM.play(g, 1, ['attack']); BM.close(g); eq([g.turn, g.left], [2, 4]);
  BM.draw(g, 2); eq([g.turn, g.left], [2, 3]);
});
test('爆炸貓：休想擋掉、再休想又有效，不能擋自己剛出的', function () {
  var g = bmGame([['skip', 'nope'], ['nope'], ['cat1']], ['cat2', 'bomb', 'bomb']); BM.play(g, 0, ['skip']); assert(!BM.nope(g, 0) && !BM.nope(g, 2)); assert(BM.nope(g, 1)); assert(BM.nope(g, 0)); BM.close(g); eq(g.turn, 1);
  g = bmGame([['skip'], ['nope'], ['cat1']], ['cat2', 'bomb', 'bomb']); BM.play(g, 0, ['skip']); BM.nope(g, 1); BM.close(g); eq([g.turn, g.phase], [0, 'play']);
});
test('爆炸貓：拆除放回去、沒有拆除就出局、剩一個人贏', function () {
  var g = bmGame([['defuse'], ['cat1']], ['bomb', 'cat2', 'cat3']); BM.draw(g, 0); eq(g.phase, 'bomb'); assert(!BM.place(g, 0, 5)); assert(BM.place(g, 0, 0)); eq(g.deck[0], 'bomb'); eq([g.turn, g.hands[0].length], [1, 0]);
  assert(JSON.stringify(BM.view(g).log).indexOf('0,"bomb"') < 0); BM.draw(g, 1); eq(g.phase, 'boom'); BM.next(g); eq([g.phase, g.winner, g.out], ['over', 0, [1]]);
});
test('爆炸貓：恩惠、兩張、三張、五張不同', function () {
  var g = bmGame([['favor', 'cat1', 'cat1'], ['skip', 'cat2']], ['cat3', 'bomb']); assert(!BM.play(g, 0, ['cat1'], 1) && !BM.play(g, 0, ['favor'], 0)); BM.play(g, 0, ['favor'], 1); BM.close(g); eq(g.phase, 'give'); assert(!BM.give(g, 1, 'nope')); BM.give(g, 1, 'cat2'); eq(BM.count(g.hands[0], 'cat2'), 1); eq([g.turn, g.phase], [0, 'play']);
  BM.play(g, 0, ['cat1', 'cat1'], 1); BM.close(g); eq(BM.count(g.hands[0], 'skip'), 1); eq(g.hands[1], []);
  g = bmGame([['cat1', 'cat1', 'cat1'], ['nope']], ['cat3', 'bomb']); assert(!BM.play(g, 0, ['cat1', 'cat1', 'cat1'], 1, 'bomb')); BM.play(g, 0, ['cat1', 'cat1', 'cat1'], 1, 'nope'); BM.close(g); eq(g.hands[0], ['nope']);
  g = bmGame([['cat1', 'cat2', 'cat3', 'cat4', 'cat5'], ['nope']], ['cat3', 'bomb']); assert(!BM.play(g, 0, g.hands[0].slice(), -1, 'defuse')); g.pile = ['defuse', 'skip']; BM.play(g, 0, g.hands[0].slice(), -1, 'defuse'); BM.close(g); eq(g.hands[0], ['defuse']); assert(g.pile.indexOf('defuse') < 0);
});
test('爆炸貓：公開畫面沒有手牌和牌堆順序；偷看只給本人，洗混後作廢', function () {
  var g = bmGame([['future', 'shuffle'], ['nope']], ['cat3', 'bomb', 'skip', 'cat1']); BM.play(g, 0, ['future']); BM.close(g); eq(BM.secret(g, 0).peek, ['cat3', 'bomb', 'skip']); eq(BM.secret(g, 1).peek, null);
  var v = BM.view(g); assert(!('hands' in v) && !('peek' in v) && !('note' in v) && !('stats' in v)); eq(v.deck, 4); BM.play(g, 0, ['shuffle']); BM.close(g); eq(BM.secret(g, 0).peek, null);
});
test('爆炸貓：2～5 人電腦對打都玩得完', function () {
  for (var n = 2; n < 6; n++) for (var k = 0; k < 60; k++) {
    var g = BM.newGame(n), s = 0, lv = ['easy', 'normal', 'hard'][k % 3];
    while (g.phase !== 'over' && s++ < 2000) { var a = BM.actor(g), i, did = false; if (g.phase === 'nope') { for (i = 0; i < n && !did; i++) did = BM.wantNope(BM.view(g), g.hands[i], i, lv) && BM.nope(g, i); if (!did) BM.close(g); } else if (g.phase === 'boom') BM.next(g); else if (g.phase === 'bomb') assert(BM.place(g, a, BM.wherePut(BM.view(g), lv))); else if (g.phase === 'give') BM.auto(g, a); else { var t = BM.think(BM.view(g), BM.secret(g, a), a, lv); assert(t.draw ? BM.draw(g, a) : BM.play(g, a, t.cards, t.to, t.want), '電腦出錯牌 ' + JSON.stringify(t)); } }
    assert(g.phase === 'over' && BM.living(g) === 1, n + ' 人沒玩完');
  }
});
test('爆炸貓：排行榜；新檔都接進網頁、離線清單和舊 iPad', function () {
  var g = bmGame([['defuse'], []], ['bomb', 'bomb']); BM.draw(g, 0); BM.place(g, 0, 0); BM.draw(g, 1); BM.next(g); var r = BM.record(g, [{ name: 'a', avatar: 'cat' }, { name: 'b', avatar: 'cat' }], 1);
  eq(BM.standings([r, r].map(BM.normRecord)).map(function (x) { return [x.rank, x.name, x.wins, x.games, x.defused]; }), [[1, 'a', 2, 2, 2], [2, 'b', 0, 2, 0]]); eq(BM.record(g, [{ name: 'a' }, { name: 'b', ai: 1 }], 1), null); eq(BM.normRecord({ ts: 1, ps: 5 }), null);
  var rd = function (f) { return fs.readFileSync(path.join(__dirname, '..', f), 'utf8'); }, html = rd('index.html'), sw = rd('sw.js');
  ['boom.css', 'boom-engine.js', 'boom-net.js', 'boom-art.js', 'boom-cards.js', 'boom.js', 'boom-board.js'].forEach(function (f) { assert(html.indexOf(f + '?v=') > 0 && sw.indexOf("'./" + f + "?v=") > 0, f); }); assert(rd('old-ipad.css').indexOf('.bm-seat') > 0);
});

/* ---------- 阿瓦隆 ---------- */
var AVA = require(path.join(__dirname, '..', 'avalon-engine.js'));
function avaGame(n) { var g = AVA.newGame(n); g.roles = AVA.CAST.slice(0, n); g.leader = 0; for (var i = 0; i < n; i++) AVA.ready(g, i); return g; } // 0 梅林 1 派西 2 刺客 3 莫甘娜 4、5 忠臣 6 爪牙 7 忠臣
function avaVote(g, team, yes) { assert(AVA.pick(g, team) && AVA.call(g)); for (var i = 0; i < g.n; i++) assert(AVA.vote(g, i, i < yes)); }
function avaQuest(g, team, bad) { avaVote(g, team, g.n); AVA.next(g); team.forEach(function (p) { assert(AVA.act(g, p, bad.indexOf(p) < 0)); }); }
test('阿瓦隆：過半才通過，平手否決、換隊長；連續五次否決壞人贏', function () {
  var g = avaGame(6); avaVote(g, [0, 1], 3); assert(!g.log[0].ok, '3 比 3 是否決'); AVA.next(g); eq([g.phase, g.leader, g.rejects], ['pick', 1, 1]); avaVote(g, [0, 1], 4); assert(g.log[1].ok);
  g = avaGame(5); for (var k = 0; k < 5; k++) { avaVote(g, [0, 1], 2); AVA.next(g); } eq([g.phase, g.winner, g.why], ['over', 'evil', 'reject']);
});
test('阿瓦隆：人數不對不能出發，好人不能出失敗，不在隊裡不能出', function () {
  var g = avaGame(5); assert(!AVA.pick(g, [0, 1, 2]) && !AVA.pick(g, [0, 0]) && !AVA.pick(g, [0, 9]) && !AVA.pick(g, 'x')); assert(AVA.pick(g, [0]) && !AVA.call(g)); avaVote(g, [0, 2], 5); assert(!AVA.vote(g, 0, true)); AVA.next(g);
  assert(!AVA.act(g, 0, false) && !AVA.act(g, 4, true) && AVA.act(g, 2, false) && !AVA.act(g, 2, true) && AVA.act(g, 0, true)); eq([g.results[0].fails, g.results[0].ok], [1, false]);
});
test('阿瓦隆：7 人以上第 4 個任務要兩張失敗', function () {
  for (var n = 5; n <= 8; n++) { var g = avaGame(n), sz = AVA.SIZES[n], t; g.quest = 3; t = n === 5 ? [0, 1, 2] : n === 6 ? [0, 1, 2] : n === 7 ? [0, 1, 2, 4] : [0, 1, 2, 4, 5]; eq(t.length, sz[3]); avaQuest(g, t, [2]); eq(g.results[0].ok, n >= 7, n + ' 人'); }
});
test('阿瓦隆：好人完成三次進刺殺，猜中梅林壞人贏、猜錯好人贏；三次失敗壞人贏', function () {
  [[0, 'evil', 'kill'], [1, 'good', 'miss']].forEach(function (x) { var g = avaGame(5); [[0, 1], [0, 1, 4], [0, 1]].forEach(function (t) { avaQuest(g, t, []); AVA.next(g); }); eq(g.phase, 'kill'); assert(!AVA.kill(g, 3, 0) && !AVA.kill(g, 2, 3)); assert(AVA.kill(g, 2, x[0])); eq([g.winner, g.why], [x[1], x[2]]); });
  var g = avaGame(5); [[0, 2], [0, 1, 2], [0, 2]].forEach(function (t) { avaQuest(g, t, [2]); AVA.next(g); }); eq([g.winner, g.why], ['evil', 'quest']);
});
test('阿瓦隆：每個角色只知道該知道的；公開畫面不會洩漏身分和誰出失敗', function () {
  var g = avaGame(7); eq(AVA.secret(g, 0).see, [2, 3, 6]); eq(AVA.secret(g, 1), { role: 'percival', how: 'maybe', see: [0, 3] }); eq(AVA.secret(g, 2).see, [3, 6]); eq(AVA.secret(g, 4).see, []);
  avaVote(g, [0, 2], 7); AVA.next(g); AVA.act(g, 2, false); var v = AVA.view(g); eq(v.done, [0, 0, 1, 0, 0, 0, 0]); assert(!('roles' in v) && !('acts' in v) && !('evils' in v) && !/merlin|assassin/.test(JSON.stringify(v)));
});
test('阿瓦隆：電腦自己玩不會卡住，好人壞人都有機會贏', function () {
  [5, 6, 7, 8].forEach(function (n) { var won = 0, K = 80; for (var k = 0; k < K; k++) { var g = AVA.newGame(n), c = 0; while (g.phase !== 'over') { assert(++c < 400, '卡住 ' + g.phase); if (g.phase === 'voted' || g.phase === 'quested') AVA.next(g); else if (g.phase === 'pick') assert(AVA.auto(g, g.leader) && AVA.call(g)); else assert(AVA.auto(g, AVA.waiting(g)[0]), g.phase); } if (g.winner === 'good') won++; } assert(won > K * 0.15 && won < K * 0.85, n + ' 人好人贏 ' + won); });
});
test('阿瓦隆：排行榜的分數、次數和哪些局不算', function () {
  eq(['merlin', 'loyal', 'assassin', 'morgana'].map(function (r) { return AVA.points(r, 'good', 'miss'); }), [3, 2, 0, 0]); eq(['merlin', 'assassin', 'morgana'].map(function (r) { return AVA.points(r, 'evil', 'kill'); }), [0, 3, 2]); eq(AVA.points('assassin', 'evil', 'quest'), 2, '沒猜就贏不加分');
  var g = avaGame(5), who = ['a', 'b', 'c', 'd', 'e'].map(function (n, i) { return { name: n, avatar: 'cat', skip: i > 2 }; }); eq(AVA.record(g, who, 1), null, '沒玩完不記'); g.phase = 'over'; g.winner = 'good'; g.why = 'miss'; var x = AVA.record(g, who, 1); eq(x.ps.map(function (p) { return p.n; }), ['a', 'b', 'c'], '電腦和離開的不記');
  eq(AVA.record(g, who.map(function (w, i) { return { name: w.name, avatar: 'cat', skip: i > 0 }; }), 1), null, '一個真人不記'); g.winner = 'evil'; g.why = 'kill'; var y = AVA.record(g, who, 2);
  eq(AVA.standings([x, y].map(AVA.normRecord)).map(function (r) { return [r.rank, r.name, r.points, r.games, r.wins, r.good, r.evil, r.hid, r.hits]; }), [[1, 'a', 3, 2, 1, 1, 0, 1, 0], [1, 'c', 3, 2, 1, 0, 1, 0, 1], [3, 'b', 2, 2, 1, 1, 0, 0, 0]]);
  eq(AVA.normRecord({ ts: 1, w: 'good', ps: [{ n: 'x', r: 'constructor' }, { n: 'y', r: 'loyal' }] }), null); eq(AVA.normRecord({ ts: 'x', ps: 5 }), null);
});
test('阿瓦隆：營火配樂很輕，有人講話更小聲，檔案在、會另外存起來', function () {
  var M = require(path.join(__dirname, '..', 'avalon-music.js')), f = path.join(__dirname, '..', 'avalon-song.mp3'), sw = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8'), size = fs.statSync(f).size; assert(size > 3e5 && size < 1e6, '大小 ' + size); assert(M.SONG.indexOf('avalon-song.mp3?v=') === 0 && sw.indexOf("SONG_CACHE = 'catmj-avalon-song-" + M.SONG.split('=')[1] + "'") > 0, '版號要一致');
  eq([M.level({ on: false }), M.level({ on: true, peers: {} }), M.level({ on: true, speakingSelf: true }), M.level({ on: true, peers: { a: { speaking: true } } })], [M.LEVEL.normal, M.LEVEL.voice, M.LEVEL.talk, M.LEVEL.talk]); assert(M.LEVEL.normal <= 0.2 && M.LEVEL.normal > M.LEVEL.voice && M.LEVEL.voice > M.LEVEL.talk);
});
test('阿瓦隆：新檔都接進網頁、離線清單和舊 iPad', function () {
  var rd = function (f) { return fs.readFileSync(path.join(__dirname, '..', f), 'utf8'); }, html = rd('index.html'), sw = rd('sw.js');
  ['avalon.css', 'avalon-engine.js', 'avalon-net.js', 'avalon-art.js', 'avalon.js', 'avalon-board.js', 'avalon-music.js'].forEach(function (f) { assert(html.indexOf(f + '?v=') > 0 && sw.indexOf("'./" + f + "?v=") > 0, f); }); assert(rd('old-ipad.css').indexOf('.av-seat') > 0);
});
/* ---------- 妙語說書人 ---------- */
var TL = require(path.join(__dirname, '..', 'tale-engine.js'));
function tlVote(n, st, votes) { // votes[i]＝投給誰的圖（-1 沒投）
  var g = TL.newGame(n); g.st = st; TL.tell(g, st, g.hands[st][0]); TL.closePlay(g); votes.forEach(function (to, i) { if (to >= 0) assert(TL.vote(g, i, g.table.findIndex(function (t) { return t.by === to; })), i + '投' + to); }); TL.closeVote(g); return g;
}
test('妙語：計分（有人猜中、全中、全沒中、騙到票、沒投票）', function () {
  eq(tlVote(4, 0, [-1, 0, 0, 1]).gain, [3, 4, 3, 0], '兩個猜中、1 號騙到一票'); eq(tlVote(4, 0, [-1, 0, 0, 0]).gain, [0, 2, 2, 2], '全部猜中');
  eq(tlVote(4, 0, [-1, 2, 1, 1]).gain, [0, 4, 3, 2], '全部沒猜中'); eq(tlVote(5, 2, [2, 2, -1, -1, 0]).gain, [4, 3, 3, 0, 0], '沒投的人沒分');
  eq(tlVote(5, 2, [2, 2, -1, -1, 2]).gain, [2, 2, 0, 0, 2], '有投的全中，沒投的不算'); eq(tlVote(4, 0, [-1, -1, -1, -1]).gain, [0, 0, 0, 0], '沒人投');
});
test('妙語：3 人各出 2 張手牌 7 張，4～8 人各出 1 張手牌 6 張；牌不會重複或不見', function () {
  for (var n = 3; n <= 8; n++) for (var t = 0; t < 6; t++) {
    var g = TL.newGame(n), size = n === 3 ? 7 : 6, turn = 0;
    while (g.phase !== 'over') {
      var all = g.deck.concat(g.disc); g.hands.forEach(function (h) { eq(h.length, size); all = all.concat(h); }); eq(all.slice().sort(function (a, b) { return a - b; }), Array.from({ length: 168 }, function (_, i) { return i + 1; }), n + ' 人第 ' + g.round + ' 輪');
      if (turn++ % 5 === 4) { var s = g.st, h = JSON.stringify(g.hands), sc = JSON.stringify(g.score); assert(TL.pass(g)); eq(g.st, (s + 1) % n); eq(JSON.stringify([g.hands, g.score]), '[' + h + ',' + sc + ']', '跳過不換牌不計分'); eq(g.skip, s); }
      assert(TL.tell(g, g.st, g.hands[g.st][2])); eq(g.skip, -1); TL.closePlay(g); eq(g.table.length, n === 3 ? 5 : n);
      for (var i = 0; i < n; i++) if (i !== g.st) { var ks = g.table.map(function (x, k) { return x.by === i ? -1 : k; }).filter(function (k) { return k >= 0; }); assert(TL.vote(g, i, ks[Math.floor(Math.random() * ks.length)])); }
      assert(TL.goodView(JSON.parse(JSON.stringify(TL.view(g))), n)); TL.closeVote(g); assert(TL.goodView(JSON.parse(JSON.stringify(TL.view(g))), n)); var top = Math.max.apply(null, g.score); TL.next(g); eq(g.phase === 'over', top >= 30, '到 30 分才結束'); assert(turn < 300);
    }
  }
  assert(!TL.newGame(2) && !TL.newGame(9) && !TL.newGame(3.5)); eq(TL.ranks([30, 12, 30, 5]), [1, 3, 1, 4], '同分並列');
});
test('妙語：不能亂按（不是說書人、不是自己的牌、投自己、說書人投票）', function () {
  var g = TL.newGame(4); g.st = 1; assert(!TL.tell(g, 0, g.hands[0][0]) && !TL.tell(g, 1, g.hands[0][0]) && !TL.play(g, 0, g.hands[0][0])); assert(TL.tell(g, 1, g.hands[1][0]));
  assert(!TL.play(g, 1, g.hands[1][0]), '說書人不用再出'); assert(!TL.play(g, 0, g.hands[2][0])); var c = g.hands[0][3]; assert(TL.play(g, 0, c) && !TL.play(g, 0, g.hands[0][0]), '只能出一張'); TL.closePlay(g);
  var own = g.table.findIndex(function (t) { return t.by === 0; }); assert(!TL.vote(g, 0, own) && !TL.vote(g, 1, own) && !TL.vote(g, 0, 9) && !TL.vote(g, 0, '1')); assert(TL.vote(g, 2, own) && TL.vote(g, 2, g.table.findIndex(function (t) { return t.by === 1; })), '可以改投');
});
test('妙語：公布前看不到哪張是誰的、誰投哪張、別人的手牌', function () {
  var g = TL.newGame(5), s = JSON.stringify(TL.view(g)); assert(!/hands|deck|plays|"card"/.test(s)); TL.tell(g, g.st, g.hands[g.st][0]); eq(TL.view(g).table, [], '出牌時看不到桌上的圖'); TL.closePlay(g); var v = TL.view(g); assert(!('by' in v) && !('votes' in v) && !('gain' in v) && v.table.length === 5);
  assert(!TL.goodView(null, 5) && !TL.goodView(v, 4) && !TL.goodView(Object.assign({}, v, { table: [0, 1, 2, 3, 4] }), 5) && !TL.goodView(Object.assign({}, v, { phase: 'show' }), 5) && !TL.goodView(Object.assign({}, v, { st: '1' }), 5));
});
test('妙語：錄音分段、檢查', function () {
  var s = Array(70001).join('A'), p = TL.cut(s); eq(p.length, 3); eq(p.join(''), s); assert(p.every(TL.goodPart) && !TL.goodPart('<b>') && !TL.goodPart('')); assert(TL.goodClip({ k: 'abc-123', n: 3, t: 'audio/mp4' }) && !TL.goodClip({ k: 'abc-123', n: 99, t: 'audio/mp4' }) && !TL.goodClip({ k: 'abc-123', n: 1, t: 'text/html' }) && !TL.goodClip(null));
});
test('妙語：168 張圖都在，新檔都接進網頁、離線清單和舊 iPad', function () {
  var rd = function (f) { return fs.readFileSync(path.join(__dirname, '..', f), 'utf8'); }, html = rd('index.html'), sw = rd('sw.js');
  for (var i = 1; i <= 168; i++) { var b = fs.readFileSync(path.join(__dirname, '..', 'tale-cards', (i < 10 ? '0' : '') + i + '.jpg')); assert(b[0] === 0xff && b[1] === 0xd8 && b.length > 15000 && b.length < 200000, '圖 ' + i + ' ' + b.length); }
  ['tale.css', 'tale-engine.js', 'tale-net.js', 'tale-rec.js', 'tale.js'].forEach(function (f) { assert(html.indexOf(f + '?v=') > 0 && sw.indexOf("'./" + f + "?v=") > 0, f); }); assert(rd('old-ipad.css').indexOf('.tl-card') > 0); assert(/k === CACHE \|\| k === TALE_CACHE/.test(sw), '改版不用重新下載圖');
  var E = require('../tale-engine.js'), g = E.newGame(8, 90); eq(E.CARDS, 168); var all = g.deck.concat.apply(g.deck, g.hands).sort(function (a, b) { return a - b; }); eq(all.length, 168); all.forEach(function (c, i) { eq(c, i + 1); });
  assert(sw.indexOf('tale-cards\\/\\d{2,3}\\.jpg') > 0, '三位數的圖也要另外存');
});

/* ============================================================
   結果
   ============================================================ */
console.log('\n──────────────────────────────');
console.log('通過 ' + passed + ' 項，失敗 ' + failed + ' 項');
if (failed) {
  console.log('\n失敗清單：');
  failures.forEach(function (f) { console.log('  - ' + f); });
  process.exit(1);
}
console.log('全部通過 ✔');
