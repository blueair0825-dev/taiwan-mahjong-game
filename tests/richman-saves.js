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

/* 房間設定依2/3/4人分開記：互不覆蓋、切回自動帶入、舊單份搬移 */
global.document = { addEventListener: noop, getElementById: function () { return null; },
  querySelectorAll: function () { return []; }, createElement: function () { return {}; }, head: { appendChild: noop } };
delete store['catmj-richman-pref'];
eval(fs.readFileSync(path.join(__dirname, '..', 'richman.js'), 'utf8'));
var PREF = global.Richman.pref, SETP = global.Richman.setPref;
ok(!!PREF && !!SETP, '分人數設定：pref/setPref 在');
SETP({ playerCount: 2 });
SETP({ rounds: 11, roundsCustom: true, diceCount: 2, diceCustom: true, startCash: 21000, startCashCustom: true,
  priceMult: 3, godsEnabled: ['wealth'], color: 'pink', level: 3, turnSecs: 30, shopEnabled: false, aiShopEnabled: false, startCardsEnabled: true, startCards: ['missile','trap','trap'] });
SETP({ playerCount: 3 });
var p3def = PREF();
ok(p3def.shopEnabled && p3def.aiShopEnabled && !p3def.startCardsEnabled && p3def.startCards.length===0, '分人數設定：3人商店/電腦商店/開局卡用預設不帶入2人', p3def);
ok(p3def.playerCount === 3 && p3def.rounds === 60 && p3def.diceCount === 2 && p3def.startCash === 30000 && p3def.priceMult === 1 && !p3def.bankEnabled && p3def.color === 'red',
  '分人數設定：切3人不帶入2人設定（用3人預設）', p3def);
SETP({ rounds: 0, roundsCustom: true, diceCount: 1, diceCustom: true, startCash: 33000, startCashCustom: true,
  priceMult: 2, godsEnabled: [], bankEnabled: true, color: 'blue', level: 1, turnSecs: 0, shopEnabled: true, aiShopEnabled: true, startCardsEnabled: true, startCards: ['free'] });
SETP({ playerCount: 4 });
SETP({ rounds: 44, roundsCustom: true, startCash: 44000, startCashCustom: true, bankEnabled: false, color: 'green', level: 2, turnSecs: 60 });
var p2 = PREF(2), p3 = PREF(3), p4 = PREF(4);
ok(!p2.shopEnabled && !p2.aiShopEnabled && p2.startCardsEnabled && p2.startCards.join()==='missile,trap,trap', '分人數設定：2人商店關/電腦不進/開局自選卡保留', p2);
ok(p3.aiShopEnabled && p3.startCards.join()==='free', '分人數設定：3人電腦進商店/開局卡分開記', p3);
ok(p2.rounds === 11 && p2.diceCount === 2 && p2.startCash === 21000 && p2.priceMult === 3 && p2.godsEnabled.join() === 'wealth' && p2.color === 'pink' && p2.level === 3 && p2.turnSecs === 30 && !p2.bankEnabled,
  '分人數設定：2人上次設定完整保留', p2);
ok(p3.rounds === 0 && p3.diceCount === 1 && p3.startCash === 33000 && p3.priceMult === 2 && p3.godsEnabled.length === 0 && p3.bankEnabled && p3.color === 'blue' && p3.level === 1 && p3.turnSecs === 0,
  '分人數設定：3人上次設定完整保留（含銀行開/不限回合）', p3);
ok(p4.rounds === 44 && p4.startCash === 44000 && !p4.bankEnabled && p4.color === 'green' && p4.diceCount === 2,
  '分人數設定：4人上次設定完整保留', p4);
SETP({ playerCount: 2 }); ok(PREF().color === 'pink' && PREF().rounds === 11, '分人數設定：切回2人自動帶入');
SETP({ playerCount: 3 }); ok(PREF().color === 'blue' && PREF().bankEnabled, '分人數設定：切回3人自動帶入');
SETP({ color: 'purple' }, 4); ok(PREF(4).color === 'purple' && PREF(3).color === 'blue' && PREF(2).color === 'pink',
  '分人數設定：指定人數寫入不動其他人數（房間/客人選色）');
SETP({ body: 'hoodie' }); ok(PREF(2).body === 'hoodie' && PREF(4).body === 'hoodie', '分人數設定：衣服全人數共用');
store['catmj-richman-pref'] = JSON.stringify({ playerCount: 3, rounds: 33, roundsCustom: true, color: 'orange', bankEnabled: true, body: 'dress' });
ok(PREF().playerCount === 3 && PREF().rounds === 33 && PREF().color === 'orange' && PREF().bankEnabled && PREF().body === 'dress',
  '分人數設定：舊單份搬進原本3人');
ok(PREF(2).rounds === 30 && PREF(2).color === 'red' && PREF(4).rounds === 90, '分人數設定：舊單份不污染其他人數');


ok((netSrc.match(/aiShopEnabled/g)||[]).length>=9 && (netSrc.match(/startCards/g)||[]).length>=9, '客人跟房主：電腦商店開關+開局自選卡進房間廣告/pack/備份/客人接收');
ok(jsSrc.indexOf('電腦進不進商店')>=0 && jsSrc.indexOf('開局帶哪些卡片')>=0 && jsSrc.indexOf('startcard-plus')>=0, '設定介面：電腦商店開關+開局卡加減張數在');
console.log('\n通過 ' + pass + '，失敗 ' + fail);
if (fail) { console.log('失敗項目：\n- ' + failures.join('\n- ')); process.exit(1); }
process.exit(0);
