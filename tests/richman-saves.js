#!/usr/bin/env node
/* 地產大亨存檔5格＋歷程＋電腦速度：node tests/richman-saves.js（mock bridge/localStorage，不需瀏覽器） */
'use strict';
var fs = require('fs'), path = require('path'), pass = 0, fail = 0, failures = [];
function ok(c, name, more) { if (c) { pass++; console.log('  ✓ ' + name); } else { fail++; failures.push(name); console.log('  ✗ ' + name + (more ? ' — ' + JSON.stringify(more).slice(0, 400) : '')); } }

var store = {};
global.localStorage = {
  getItem: function (k) { return k in store ? store[k] : null; },
  setItem: function (k, v) { store[k] = String(v); },
  removeItem: function (k) { delete store[k]; }
};
global.window = global;
global.addEventListener = function () {};
global.document = { addEventListener: function () {} };
global.location = { search: '' };
var noop = function () {};
function careMock() { return { reset: noop, enter: noop, beat: noop, guest: function () { return false; }, host: function () { return 0; }, back: noop, online: noop, wait: function () { return false; } }; }
function heirMock() { return { reset: noop, enter: noop, stamp: function (x) { return x; }, hostHear: function () { return false; }, hear: function () { return false; }, can: function () { return false; }, give: function () { return false; } }; }
function pauseMock() { return { reset: noop, away: noop, box: function () { return null; }, off: function () { return 0; }, held: function () { return false; }, carry: noop, start: noop, stuck: function () { return false; }, pick: noop, clock: noop, expire: function () { return false; }, read: noop, heard: function () { return false; } }; }
function autoMock() { return { clear: noop, take: noop, mine: function () { return false; }, set: noop, seen: noop, hear: function () { return true; } }; }
global.__richmanBridge = {
  state: { clientId: 'me-1', nickname: 'Boss', avatarId: 'handsome' },
  roomCare: careMock, roomHeir: heirMock, roomPause: pauseMock, roomAuto: autoMock,
  normalizeAvatarId: function (a) { return a || 'handsome'; },
  newRoom: function () { return { token: 'tok', name: '房間', fill: noop }; },
  enterRoom: noop, leaveRoom: noop, syncVoiceScope: noop, toast: noop, sfx: noop,
  mqttPublish: function () { return true; },
  topicToHost: function () { return 'tohost'; }, topicGuest: function (id) { return 'guest/' + id; }, topicHallRooms: function () { return 'hall'; }
};
global.RichmanEngine = require(path.join(__dirname, '..', 'richman-engine.js'));
eval(fs.readFileSync(path.join(__dirname, '..', 'richman-net.js'), 'utf8'));
var NET = global.RichmanNet, N = NET.state, E = global.RichmanEngine;
ok(!!NET && NET.SAVE_MAX === 5, '存檔：最多5格 API 在');

/* 開單人局，改出完整狀態 */
NET.solo({ playerCount: 2, rounds: 30, diceCount: 1, startCash: 15000, priceMult: 2, godsEnabled: E.GODS.slice(), color: 'blue', level: 2 });
ok(N.mode === 'solo' && N.phase === 'playing' && N.g, '存檔：單人局開始');
var g = N.g, me = N.me;
g.round = 12; g.players[me].cash = 7777; g.players[me].cards = ['turtle', 'deed'];
g.players[me].god = { type: 'wealth', left: 3 }; g.players[me].pos = 5;
var li = g.tiles.findIndex(function (t) { return t.type === 'land'; });
g.tiles[li].owner = me; g.tiles[li].level = 2; g.tiles[li].buildCosts = [500, 500];
g.log.push({ seq: 9001, type: 'turn', seat: me, round: 12 },
  { seq: 9002, type: 'dice', seat: me, dice: [4], steps: 4 },
  { seq: 9003, type: 'rent', seat: 1 - me, owner: me, amount: 888, tile: li });
ok(NET.canSave(), '存檔：單人進行中可存');

/* 存滿5格 */
for (var i = 0; i < 5; i++) {
  g.players[me].cash = 7000 + i;
  var r = NET.saveSlot(i, false);
  ok(r.ok && r.summary && r.summary.slot === i && r.summary.playerCount === 2 && r.summary.round === 12, '存檔：存入第' + (i + 1) + '格＋摘要（人數/回合）', r);
}
var slots = NET.saveSlots();
ok(slots.length === 5 && slots.every(Boolean), '存檔：5格全滿');
ok(slots[0].priceIndex >= 200 && slots[0].total > slots[0].cash && slots[0].names.length === 2, '存檔：摘要含物價指數/總資產/玩家名', slots[0]);
ok(!NET.saveSlot(5, false).ok && !NET.saveSlot(-1, false).ok, '存檔：第6格/負格拒絕（最多5格）');
ok(!NET.saveSlot(0, false).ok && NET.saveSlot(0, false).error === 'exists', '存檔：覆蓋未確認拒絕');
g.players[me].cash = 12345;
ok(NET.saveSlot(0, true).ok && NET.saveSlots()[0].cash === 12345, '存檔：確認覆蓋後更新');

/* 讀回完整狀態＋歷程 */
g.players[me].cash = 1; g.players[me].cards = []; g.players[me].god = null; g.round = 99;
var lr = NET.loadSlot(0);
ok(lr.ok && N.mode === 'solo' && N.phase === 'playing', '讀檔：讀回單人局');
ok(N.g.players[N.me].cash === 12345 && N.g.round === 12, '讀檔：現金/回合還原');
ok(N.g.players[N.me].cards.join(',') === 'turtle,deed', '讀檔：卡片還原');
ok(N.g.players[N.me].god && N.g.players[N.me].god.type === 'wealth' && N.g.players[N.me].god.left === 3, '讀檔：神明還原');
ok(N.g.tiles[li].owner === N.me && N.g.tiles[li].level === 2, '讀檔：土地/房級還原');
ok(N.g.players[N.me].color === 'blue', '讀檔：代表色還原', N.g.players[N.me].color);
ok(N.g.priceMult === 2 && N.priceMult === 2, '讀檔：物價倍數設定還原');
ok(N.g.log.some(function (e) { return e.seq === 9003 && e.type === 'rent'; }), '歷程：存檔一起存、讀回還在');
ok(NET.saveSlots()[0].cash === 12345, '讀檔：不動存檔本身');

/* 刪除 */
ok(NET.deleteSlot(4).ok && NET.saveSlots()[4] === null, '刪除：第5格刪掉變空');
ok(!NET.deleteSlot(4).ok && !NET.loadSlot(4).ok, '刪除：空格再刪/讀拒絕');
ok(NET.saveSlot(4, false).ok, '刪除：空格可再存');

/* 連線局不存不讀 */
var keepMode = N.mode; N.mode = 'host';
ok(!NET.canSave() && NET.saveSlot(1, true).error === 'online', '連線：房主局拒存');
ok(NET.loadSlot(1).error === 'online', '連線：連線中拒讀');
N.mode = 'guest';
ok(NET.saveSlot(1, true).error === 'online' && NET.loadSlot(1).error === 'online', '連線：客人局拒存拒讀');
N.mode = keepMode;

/* 舊單人自動續玩相容 */
ok(!!NET.saved(true), '相容：舊「繼續上一局」自動存檔還在');
var before = N.g.players[N.me].cash;
ok(NET.resume(true) && N.g.players[N.me].cash === before, '相容：舊續玩讀得回來');

/* 壞存檔不吃 */
var raw = JSON.parse(store['catmj-richman-saves']); raw[2] = { savedAt: 1, snap: { id: '別人', who: [], seats: [], g: null, phase: 'playing' } };
store['catmj-richman-saves'] = JSON.stringify(raw);
ok(NET.saveSlots()[2] === null && !NET.loadSlot(2).ok, '存檔：壞格/別人的格當空格');

/* 電腦速度常數（改前→改後） */
var netSrc = fs.readFileSync(path.join(__dirname, '..', 'richman-net.js'), 'utf8');
var jsSrc = fs.readFileSync(path.join(__dirname, '..', 'richman.js'), 'utf8');
ok(netSrc.indexOf('N.animMs + 350 + Math.random() * 250') >= 0, '速度：電腦思考停頓 1000~1700→350~600ms');
ok(netSrc.indexOf('ms += 750') >= 0 && netSrc.indexOf('* 280') >= 0 && netSrc.indexOf('cards * 1200') >= 0, '速度：動畫估算 骰750/格280/卡1200');
ok(jsSrc.indexOf('}, 750); // 骰子揭曉') >= 0 && jsSrc.indexOf('teleport ? 340 : 280') >= 0, '速度：畫面骰子750、逐格280同步');
ok(jsSrc.indexOf("data-rm=\"history\"") >= 0 && jsSrc.indexOf('rm-fab-row') >= 0, '歷程：按鈕在地圖中間按鈕組');
ok(!/btn btn-blue" data-rm="history"/.test(jsSrc), '歷程：不在選單裡');

console.log('\n通過 ' + pass + '，失敗 ' + fail);
if (fail) { console.log('失敗項目：\n- ' + failures.join('\n- ')); process.exit(1); }
process.exit(0);
