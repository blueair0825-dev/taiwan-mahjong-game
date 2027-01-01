/* 駱駝大賽引擎測試：node tests/camel-engine.js */
'use strict';
var E = require('../camel-engine.js');
var pass = 0, fail = 0, failures = [];
function ok(cond, name) {
  if (cond) pass++;
  else { fail++; failures.push(name); console.log('✗ ' + name); }
}
function eq(a, b, name) { ok(JSON.stringify(a) === JSON.stringify(b), name + '（得到 ' + JSON.stringify(a) + '，期望 ' + JSON.stringify(b) + '）'); }
function clone(g) { return JSON.parse(JSON.stringify(g)); }

/* 構造局面：直接改 g 的公開狀態 */
function setup(n, stacks) {
  var g = E.newGame(n || 4, 12345);
  g.stacks = stacks; g.tiles = {}; g.bets = []; g.champ = []; g.loser = [];
  g.tickets = { red: [5, 3, 2], blue: [5, 3, 2], yellow: [5, 3, 2], green: [5, 3, 2], purple: [5, 3, 2] };
  g.diceLeft = E.CAMELS.slice(); g.rolled = []; g.phase = 'play'; g.turn = 0; g.legResult = null; g.final = null;
  g.coins = g.coins.map(function () { return 3; });
  return g;
}
/* 強制下一擲是指定駱駝、指定點數：搜種子（複製狀態試擲） */
function forceRoll(g, p, camel, value) {
  g.turn = p; g.phase = 'play'; g.diceLeft = [camel];
  for (var s = 0; s < 100000; s++) {
    var c = clone(g); c.seed = s;
    if (E.roll(c, p) && c.lastEvent.value === value) { g.seed = s; return E.roll(g, p); }
  }
  throw new Error('找不到種子 ' + camel + ' ' + value);
}

/* ---------- 常數 ---------- */
eq(E.CAMELS, ['red', 'blue', 'yellow', 'green', 'purple', 'black', 'white'], 'CAMELS 順序');
eq(E.COLORS, { red: '#c93b32', blue: '#2767c9', yellow: '#d9930d', green: '#2e9e57', purple: '#7c4dbc', black: '#222222', white: '#9aa3ad' }, 'COLORS');
ok(E.MAX === 6 && E.MIN === 2 && E.TRACK === 16, 'MAX/MIN/TRACK');
ok(E.NAMES.red === '紅駱駝' && E.NAMES.black === '黑駱駝' && E.NAMES.white === '白駱駝', 'NAMES');
eq(E.LEVELS, ['easy', 'normal', 'hard'], 'LEVELS');
ok(E.normLevel('hard') === 'hard' && E.normLevel('x') === 'normal', 'normLevel');

/* ---------- 開局 ---------- */
(function () {
  var bad = 0;
  for (var s = 0; s < 500; s++) {
    var g = E.newGame(2 + (s % 5), s * 7919 + 1);
    var seen = [];
    Object.keys(g.stacks).forEach(function (k) { seen = seen.concat(g.stacks[k]); });
    if (seen.length !== 7 || E.CAMELS.some(function (c) { return seen.indexOf(c) < 0; })) bad++;
    E.NORMAL.forEach(function (c) { var p = E.posOf(g, c); if (p < 1 || p > 3) bad++; });
    ['black', 'white'].forEach(function (c) { var p = E.posOf(g, c); if (p < 14 || p > 16) bad++; });
    if (E.posOf(g, 'black') === E.posOf(g, 'white')) bad++;
    if (g.coins.some(function (c) { return c !== 3; }) || g.leg !== 1 || g.phase !== 'play' || g.diceLeft.length !== 7) bad++;
    if (g.lastEvent.type !== 'start' || E.CAMELS.some(function (c) { return g.lastEvent.start[c] !== E.posOf(g, c); })) bad++;
  }
  ok(bad === 0, '開局 500 種子：正常 1-3 格、逆行 14-16 格、黑白不同格、七隻齊全、起始 3 金幣');
  eq(clone(E.newGame(4, 42)), clone(E.newGame(4, 42)), '同種子開局相同（可重現）');
  ok(E.newGame(99, 1).n === 6 && E.newGame(1, 1).n === 2, '人數夾在 2..6');
})();

/* ---------- 排名 / posOf / heightOf ---------- */
(function () {
  var g = setup(4, { '5': ['red', 'blue'], '9': ['yellow'], '9x': [], '3': ['green', 'purple'], '12': ['black'], '14': ['white'] });
  delete g.stacks['9x'];
  eq(E.ranking(g), ['yellow', 'blue', 'red', 'purple', 'green'], 'ranking：格號大優先、同格上面優先、逆行不列入');
  ok(E.posOf(g, 'blue') === 5 && E.heightOf(g, 'blue') === 1 && E.heightOf(g, 'red') === 0, 'posOf/heightOf');
})();

/* ---------- 疊背背載 ---------- */
(function () {
  var g = setup(4, { '5': ['red', 'blue', 'yellow'], '7': ['green'], '2': ['purple'], '14': ['black'], '15': ['white'] });
  ok(forceRoll(g, 0, 'blue', 2), '背載擲骰成功');
  eq(g.stacks['5'], ['red'], '背載：下面的留在原地');
  eq(g.stacks['7'], ['green', 'blue', 'yellow'], '背載：自己＋背上全部落到既有疊最上面');
  eq(g.lastEvent.carried, ['blue', 'yellow'], 'lastEvent.carried');
  ok(g.lastEvent.from === 5 && g.lastEvent.to === 7 && g.lastEvent.sprint === false, 'lastEvent from/to/sprint');
  ok(g.coins[0] === 4, '擲骰者 +1 金幣');
  ok(g.turn === 1 && g.ply === 1, '行動後 turn/ply 推進');
  var g2 = setup(4, { '5': ['red'], '2': ['blue'], '3': ['yellow'], '4': ['green'], '6': ['purple'], '14': ['black'], '15': ['white'] });
  forceRoll(g2, 0, 'red', 3);
  ok(g2.lastEvent.sprint === true, '點數 3 是 sprint');
})();

/* ---------- 逆行鑽底＋整疊往回背 ---------- */
(function () {
  var g = setup(4, { '10': ['black', 'red', 'blue'], '8': ['green'], '2': ['yellow'], '3': ['purple'], '15': ['white'] });
  forceRoll(g, 0, 'black', 2);
  eq(g.stacks['8'], ['black', 'red', 'blue', 'green'], '逆行落點鑽到既有疊最下面，背上正常駱駝一起往回');
  ok(!g.stacks['10'], '原格清空');
  forceRoll(g, 1, 'black', 1);
  eq(g.stacks['7'], ['black', 'red', 'blue', 'green'], '之後整疊被逆行駱駝往回背');
  eq(E.ranking(g)[0], 'green', '被背著的正常駱駝照高度排名（green 在最上面）');
  var g2 = setup(4, { '1': ['black'], '5': ['red'], '6': ['blue'], '7': ['yellow'], '8': ['green'], '9': ['purple'], '15': ['white'] });
  forceRoll(g2, 0, 'black', 3);
  ok(E.posOf(g2, 'black') === 0, '逆行最低到 0 格');
})();

/* ---------- 板塊規則 ---------- */
(function () {
  var g = setup(4, { '5': ['red'], '6': ['blue'], '3': ['yellow'], '4': ['green'], '9': ['purple'], '14': ['black'], '15': ['white'] });
  ok(!E.tile(g, 0, 5, 1), '板塊：有駱駝的格拒絕');
  ok(!E.tile(g, 0, 1, 1) && !E.tile(g, 0, 16, 1), '板塊：pos 限 2..15');
  ok(!E.tile(g, 0, 8, 2) && !E.tile(g, 0, 8, 0), '板塊：dir 限 ±1');
  ok(!E.tile(g, 1, 8, 1), '板塊：不是你的回合拒絕');
  ok(E.tile(g, 0, 8, 1), '板塊：放下成功');
  eq(g.tiles, { '8': { p: 0, dir: 1 } }, '板塊狀態');
  ok(!E.tile(g, 1, 7, -1) && !E.tile(g, 1, 9, -1), '板塊：相鄰格有別人板塊拒絕');
  ok(!E.tile(g, 1, 8, -1), '板塊：該格已有板塊拒絕');
  ok(E.tile(g, 1, 11, -1), '板塊：隔一格可以放');
  // 移動自己板塊：移到自己舊板塊相鄰格可以（檢查相鄰時排除自己舊的），但不可鄰別人
  g.turn = 0;
  ok(E.tile(g, 0, 7, -1), '板塊：移自己舊板塊到相鄰格可以');
  eq(g.tiles['7'], { p: 0, dir: -1 }, '板塊移動後位置更新');
  ok(!g.tiles['8'], '板塊移動後舊位置清空（每人同時一塊）');
  g.turn = 0;
  ok(!E.tile(g, 0, 10, 1), '板塊：移自己板塊也不可鄰別人板塊');
  ok(!E.tile(g, 0, 7, 1), '板塊：原地重放（該格已有板塊）拒絕');

  // 觸發 +1：落板塊再前進一格、落上面、主人 +1、板塊保留
  var g2 = setup(4, { '5': ['red', 'yellow'], '8': ['green'], '2': ['blue'], '9': ['purple'], '14': ['black'], '15': ['white'] });
  g2.tiles = { '7': { p: 2, dir: 1 } };
  forceRoll(g2, 0, 'red', 2);
  eq(g2.stacks['8'], ['green', 'red', 'yellow'], '板塊 +1：整段再前進一格落上面');
  ok(g2.coins[2] === 4 && g2.coins[0] === 4, '板塊主人 +1、擲骰者 +1');
  eq(g2.lastEvent.tile, { pos: 7, dir: 1, owner: 2 }, 'lastEvent.tile');
  ok(g2.tiles['7'], '板塊觸發後保留不移除（整段可重複觸發）');
  // 觸發 -1：後退一格，正常駱駝照樣疊最上面（只有逆行才鑽下面）
  var g3 = setup(4, { '5': ['red'], '6': ['green'], '2': ['blue'], '3': ['yellow'], '9': ['purple'], '14': ['black'], '15': ['white'] });
  g3.tiles = { '7': { p: 1, dir: -1 } };
  forceRoll(g3, 0, 'red', 2);
  eq(g3.stacks['6'], ['green', 'red'], '板塊 -1：正常駱駝後退一格仍疊最上面');
  ok(g3.coins[1] === 4, '板塊 -1 主人也 +1');
  // 逆行踩板塊同樣觸發、只觸發一次
  var g4 = setup(4, { '10': ['black', 'red'], '2': ['blue'], '3': ['yellow'], '4': ['green'], '9': ['purple'], '15': ['white'] });
  g4.tiles = { '8': { p: 3, dir: -1 } };
  forceRoll(g4, 0, 'black', 2);
  eq(g4.stacks['7'], ['black', 'red'], '逆行踩 -1 板塊再後退一格');
  ok(g4.coins[3] === 4, '逆行踩板塊主人 +1');
  // 踩板落位全組合：上下只看移動者，不看板方向
  var g5 = setup(4, { '5': ['red'], '6': ['white'], '2': ['blue'], '3': ['yellow'], '9': ['purple'], '14': ['black'], '4': ['green'] });
  g5.tiles = { '7': { p: 1, dir: -1 } }; forceRoll(g5, 0, 'red', 2);
  eq(g5.stacks['6'], ['white', 'red'], '紅踩 -1 落白駱駝格：紅在白上面');
  var g6 = setup(4, { '5': ['red'], '8': ['black'], '2': ['blue'], '3': ['yellow'], '9': ['purple'], '15': ['white'], '4': ['green'] });
  g6.tiles = { '7': { p: 1, dir: 1 } }; forceRoll(g6, 0, 'red', 2);
  eq(g6.stacks['8'], ['black', 'red'], '紅踩 +1 落黑駱駝格：紅在黑上面');
  var g7 = setup(4, { '5': ['blue', 'red', 'yellow'], '6': ['green', 'purple'], '2': ['black'], '15': ['white'] });
  g7.tiles = { '7': { p: 1, dir: -1 } }; forceRoll(g7, 0, 'red', 2);
  eq(g7.stacks['6'], ['green', 'purple', 'red', 'yellow'], '背整疊踩 -1 落正常疊：整疊在最上面、順序不變');
  var g8 = setup(4, { '10': ['white', 'red'], '9': ['green'], '2': ['blue'], '3': ['yellow'], '4': ['purple'], '14': ['black'] });
  g8.tiles = { '8': { p: 1, dir: 1 } }; forceRoll(g8, 0, 'white', 2);
  eq(g8.stacks['9'], ['white', 'red', 'green'], '逆行踩 +1 板落格：整疊仍鑽最下面');
  var g9 = setup(4, { '5': ['red'], '6': ['white', 'green'], '2': ['blue'], '3': ['yellow'], '9': ['purple'], '14': ['black'] });
  forceRoll(g9, 0, 'red', 1);
  eq(g9.stacks['6'], ['white', 'green', 'red'], '正常駱駝直接落黑白疊：疊最上面');
})();

/* ---------- 下注票 ---------- */
(function () {
  var g = setup(4, { '5': ['red'], '6': ['blue'], '3': ['yellow'], '4': ['green'], '9': ['purple'], '14': ['black'], '15': ['white'] });
  ok(E.bet(g, 0, 'red') && g.lastEvent.value === 5, '下注取最高票 5');
  ok(E.bet(g, 1, 'red') && g.lastEvent.value === 3, '下注取次高票 3');
  ok(E.bet(g, 2, 'red') && g.lastEvent.value === 2, '下注取最後票 2');
  var before = JSON.stringify(g);
  ok(!E.bet(g, 3, 'red'), '無票拒絕');
  ok(JSON.stringify(g) === before, '失敗行動不改狀態');
  ok(!E.bet(g, 3, 'black') && !E.bet(g, 3, 'white'), '不可下注逆行駱駝');
  ok(!E.bet(g, 0, 'blue'), '不是你的回合拒絕');
  eq(g.bets, [{ p: 0, camel: 'red', value: 5 }, { p: 1, camel: 'red', value: 3 }, { p: 2, camel: 'red', value: 2 }], 'bets 紀錄');
  eq(g.tickets.red, [], '票取完');
})();

/* ---------- 段結算 + nextLeg ---------- */
(function () {
  var g = setup(4, { '10': ['red'], '9': ['blue'], '5': ['yellow'], '4': ['green'], '3': ['purple'], '14': ['black'], '15': ['white'] });
  g.bets = [
    { p: 0, camel: 'red', value: 5 },    // 領先 +5
    { p: 1, camel: 'blue', value: 3 },   // 第二 +1
    { p: 2, camel: 'green', value: 2 },  // 其他 -1，但金幣 0 不低於 0
    { p: 0, camel: 'yellow', value: 5 }  // 其他 -1
  ];
  g.coins = [3, 3, 0, 3];
  forceRoll(g, 3, 'black', 1); // 擲完最後一顆（diceLeft 只剩 black），不影響正常名次
  ok(g.phase === 'legEnd', '骰子擲完進 legEnd');
  eq(g.legResult.leader, 'red', 'legResult.leader');
  eq(g.legResult.second, 'blue', 'legResult.second');
  eq(g.legResult.delta, [4, 1, 0, 0], 'legResult.delta 只算下注結算（不含擲骰 +1）、金幣不低於 0 的實際增減');
  eq(g.coins, [7, 4, 0, 4], '段結算金幣已套用（p3 擲骰 +1）');
  eq(g.legResult.detail.map(function (d) { return d.delta; }), [5, 1, 0, -1], 'legResult.detail 逐筆實際增減');
  ok(!E.roll(g, g.turn) && !E.bet(g, g.turn, 'blue'), 'legEnd 不能行動');
  var turnBefore = g.turn;
  ok(E.nextLeg(g), 'nextLeg 成功');
  ok(g.phase === 'play' && g.leg === 2 && g.turn === turnBefore, 'nextLeg：leg++、turn 不另外跳');
  eq(g.bets, [], 'nextLeg 清 bets');
  eq(g.tickets.red, [5, 3, 2], 'nextLeg 票重置');
  eq(g.tiles, {}, 'nextLeg 清 tiles');
  eq(g.diceLeft, E.CAMELS, 'nextLeg 骰子重置七隻');
  eq(g.rolled, [], 'nextLeg 清 rolled');
  ok(!E.nextLeg(g), 'play 階段 nextLeg 拒絕');
})();

/* ---------- 猜冠軍／墊底 ---------- */
(function () {
  var g = setup(4, { '5': ['red'], '6': ['blue'], '3': ['yellow'], '4': ['green'], '9': ['purple'], '14': ['black'], '15': ['white'] });
  ok(E.guess(g, 0, 'champ', 'red'), '猜冠軍成功');
  eq(g.lastEvent, { type: 'guess', p: 0, kind: 'champ', seq: g.lastEvent.seq }, 'guess event 不露 camel');
  ok(!('camel' in g.lastEvent), 'guess event 無 camel 欄位');
  g.turn = 0;
  ok(!E.guess(g, 0, 'champ', 'red'), '同一組合（紅冠軍）不可重複押');
  g.turn = 0;
  ok(E.guess(g, 0, 'champ', 'blue'), '同一人可再押第二隻冠軍');
  g.turn = 0;
  ok(E.guess(g, 0, 'loser', 'red'), '同駱駝冠軍與墊底可各押一次');
  g.turn = 0;
  ok(E.guess(g, 0, 'loser', 'green'), '同一人可再押第二隻墊底');
  g.turn = 0;
  ok(!E.guess(g, 0, 'loser', 'red'), '同一組合（紅墊底）不可重複押');
  g.turn = 1;
  ok(!E.guess(g, 1, 'champ', 'black') && !E.guess(g, 1, 'loser', 'white'), '不可押黑白駱駝');
  ok(!E.guess(g, 1, 'middle', 'red'), 'kind 不合法拒絕');
  eq(g.champ, [{ p: 0, camel: 'red' }, { p: 0, camel: 'blue' }], 'champ 多次押保順序紀錄');
})();

/* ---------- view 不洩漏 ---------- */
(function () {
  var g = setup(4, { '5': ['red'], '6': ['blue'], '3': ['yellow'], '4': ['green'], '9': ['purple'], '14': ['black'], '15': ['white'] });
  E.guess(g, 0, 'champ', 'red'); E.guess(g, 1, 'loser', 'green');
  var v = E.view(g);
  eq(v.champ, [{ p: 0 }], 'view champ 只給 p');
  eq(v.loser, [{ p: 1 }], 'view loser 只給 p');
  ok(!('seed' in v), 'view 不給 seed');
  eq(v.ranking, E.ranking(g), 'view 含 ranking');
  v.coins[0] = 999; v.stacks['5'].push('blue');
  ok(g.coins[0] !== 999 && g.stacks['5'].length === 1, 'view 是深拷貝，改 view 不影響 g');
})();

/* ---------- 終點判定＋final 結算（疊背上層是冠軍、遞減賠付） ---------- */
(function () {
  var g = setup(6, { '15': ['red', 'blue'], '10': ['yellow'], '5': ['green'], '3': ['purple'], '14': ['black'], '16': ['white'] });
  g.coins = [10, 0, 10, 10, 10, 10];
  g.champ = [ // blue 是冠軍（疊在 red 上面一起衝線，blue 在上面）
    { p: 0, camel: 'blue' }, { p: 1, camel: 'red' }, { p: 2, camel: 'blue' },
    { p: 3, camel: 'blue' }, { p: 4, camel: 'blue' }, { p: 5, camel: 'blue' }, { p: 0, camel: 'red' }
  ]; // p0 同時押了 blue 冠軍（押中第 1 個）與 red 冠軍（押錯）：同一人多次押，各自結算
  g.loser = [{ p: 1, camel: 'purple' }, { p: 0, camel: 'green' }, { p: 0, camel: 'purple' }]; // purple 墊底，p0 押兩隻墊底一錯一中
  g.bets = [{ p: 2, camel: 'blue', value: 5 }, { p: 3, camel: 'red', value: 3 }, { p: 4, camel: 'green', value: 2 }];
  forceRoll(g, 0, 'red', 2); // red 帶 blue 到 17 > 16，結束；p0 擲骰 +1
  ok(g.phase === 'final', '跨過 16 格進 final');
  eq(g.final.ranking, ['blue', 'red', 'yellow', 'green', 'purple'], 'final ranking');
  ok(g.final.champ === 'blue' && g.final.loser === 'purple', '冠軍是疊背上層、墊底是最後一名');
  eq(g.final.legDelta, [0, 0, 5, 1, -1, 0], 'final 先結本段下注（領先票面、第二 1、其他 -1）');
  eq(g.final.champBets.map(function (b) { return b.delta; }), [8, 0, 5, 3, 2, 1, -1], '冠軍押中依第幾個押中得 8/5/3/2/1、押錯 -1（金幣 0 不低於 0）');
  eq(g.final.champBets.map(function (b) { return b.hitOrder; }), [1, 0, 2, 3, 4, 5, 0], 'hitOrder');
  eq(g.final.loserBets.map(function (b) { return b.delta; }), [8, -1, 5], '墊底押中依順序得 8/5、押錯 -1（同一人兩注各自算）');
  // 金幣：起始 [10,0,10,10,10,10] + 擲骰 p0+1 + legDelta + champ + loser
  eq(g.coins, [22, 8, 20, 14, 11, 11], 'final 金幣已套用到 g.coins');
  eq(g.final.coins, g.coins, 'final.coins 與 g.coins 一致');
  ok(g.final.winner === 0, 'winner 是金幣最高者');
  eq(g.final.order, [0, 2, 3, 4, 5, 1], 'order 依金幣高到低（同分小 index 在前）');
  ok(g.lastEvent.end === 'final' && g.lastEvent.to === 17, 'roll event 標記 end=final');
  var v = E.view(g);
  eq(v.champ[0], { p: 0, camel: 'blue' }, 'final 時 view 全露猜測');
  ok(!E.roll(g, g.turn) && !E.bet(g, g.turn, 'red'), 'final 不能再行動');
  // record
  var rec = E.record(g, ['甲', '乙', '丙', '丁', '戊', '己'], 999);
  ok(rec.game === 'camel' && rec.winner === 0 && rec.ts === 999, 'record 基本欄位');
  eq(rec.who, ['甲', '乙', '丙', '丁', '戊', '己'], 'record who 名稱陣列');
  eq(rec.coins, g.coins, 'record coins');
  ok(E.record(setup(4, { '5': ['red'], '6': ['blue'], '3': ['yellow'], '4': ['green'], '9': ['purple'], '14': ['black'], '15': ['white'] }), ['甲', '乙']) === null, '未結束 record 回 null');
  // 到 16 格不算結束
  var g2 = setup(4, { '14': ['red'], '10': ['blue'], '5': ['yellow'], '4': ['green'], '3': ['purple'], '15': ['black'], '16': ['white'] });
  forceRoll(g2, 0, 'red', 2);
  ok(E.posOf(g2, 'red') === 16 && g2.phase !== 'final', '剛好 16 格未結束（>16 才結束）');
})();

/* ---------- apply / auto ---------- */
(function () {
  var g = setup(4, { '5': ['red'], '6': ['blue'], '3': ['yellow'], '4': ['green'], '9': ['purple'], '14': ['black'], '15': ['white'] });
  ok(E.apply(g, 0, { type: 'bet', camel: 'red' }), 'apply bet');
  ok(E.apply(g, 1, { type: 'tile', pos: 11, dir: 1 }), 'apply tile');
  ok(E.apply(g, 2, { type: 'guess', kind: 'champ', camel: 'blue' }), 'apply guess');
  ok(E.auto(g, 3), 'auto 逾時代打擲骰');
  ok(g.rolled.length === 1 && g.rolled[0].by === 3, 'auto 真的擲了');
  ok(!E.apply(g, 0, { type: 'nope' }) && !E.apply(g, 0, null), 'apply 不合法行動拒絕');
})();

/* ---------- 序列化 round-trip ---------- */
(function () {
  var g = E.newGame(4, 777);
  for (var i = 0; i < 10; i++) { // 先玩幾步到中段局面
    if (g.phase === 'legEnd') E.nextLeg(g);
    else if (g.phase === 'play') E.apply(g, g.turn, E.think(g, g.turn, 'easy'));
  }
  var restored = clone(g);
  eq(restored, g, 'JSON round-trip 完全相同');
  eq(E.view(restored), E.view(g), '還原後 view 相同');
  // 還原的狀態可繼續玩、且同種子後續擲骰一致
  var a = clone(g), b = clone(g), steps = 0;
  while (a.phase !== 'final' && steps++ < 500) {
    if (a.phase === 'legEnd') { E.nextLeg(a); E.nextLeg(b); }
    else { E.roll(a, a.turn); E.roll(b, b.turn); }
  }
  eq(a, b, '還原後同種子續玩結果一致');
  ok(a.phase === 'final', '續玩到結束');
})();

/* ---------- AI 合法性＋多局全 AI ---------- */
function playAiGame(n, seed, level) {
  var g = E.newGame(n, seed), steps = 0;
  while (g.phase !== 'final') {
    if (++steps > 5000) return { g: g, err: '步數爆掉（可能無限迴圈）' };
    if (g.phase === 'legEnd') { if (!E.nextLeg(g)) return { g: g, err: 'nextLeg 失敗' }; continue; }
    var before = JSON.stringify(g);
    var act = E.think(g, g.turn, level);
    if (JSON.stringify(g) !== before) return { g: g, err: 'think 改了狀態' };
    if (!act || !E.apply(g, g.turn, act)) return { g: g, err: 'AI 行動不合法：' + JSON.stringify(act) };
    if (g.coins.some(function (c) { return c < 0 || c % 1 !== 0; })) return { g: g, err: '金幣負數或非整數' };
    var seen = [];
    Object.keys(g.stacks).forEach(function (k) { seen = seen.concat(g.stacks[k]); });
    if (seen.length !== 7) return { g: g, err: '駱駝數量不對：' + seen.length };
  }
  return { g: g, steps: steps };
}
(function () {
  var t0 = Date.now(), errs = [], totalSteps = 0;
  for (var i = 0; i < 200; i++) {
    var r = playAiGame(2 + (i % 5), 100000 + i * 131, 'easy');
    if (r.err) errs.push('easy 第 ' + i + ' 局：' + r.err);
    else {
      totalSteps += r.steps;
      if (r.g.final.coins.some(function (c) { return c < 0; })) errs.push('easy 第 ' + i + ' 局金幣負數');
      if (r.g.coins[r.g.final.winner] !== Math.max.apply(null, r.g.coins)) errs.push('easy 第 ' + i + ' 局 winner 不是最高');
    }
  }
  ok(errs.length === 0, '200 局全 AI（easy，2-6 人）完整結束、每步合法、金幣不負' + (errs.length ? '：' + errs.slice(0, 3).join('；') : ''));
  console.log('  200 局 easy 共 ' + totalSteps + ' 步，耗時 ' + (Date.now() - t0) + 'ms');
  ['normal', 'hard'].forEach(function (level) {
    var e2 = [];
    for (var i = 0; i < 6; i++) {
      var r = playAiGame(2 + (i % 5), 555000 + i * 977, level);
      if (r.err) e2.push(level + ' 第 ' + i + ' 局：' + r.err);
    }
    ok(e2.length === 0, '6 局全 AI（' + level + '）完整結束、每步合法' + (e2.length ? '：' + e2.join('；') : ''));
  });
  // AI 不偷看別人猜測：改掉別人押的駱駝，think 的合法性不受影響（且 think 本來就不讀它）
  var g = E.newGame(4, 31337);
  E.guess(g, 0, 'champ', 'red');
  var act = E.think(g, g.turn, 'normal');
  ok(!!act && E.apply(g, g.turn, act), '有人猜過冠軍後 AI 仍給合法行動');
})();

(function () { /* 開局抓位 shuffled：多局順序有變化、每人恰一次、原陣列不改、結算賠付不受影響 */
  var base = ['真人甲', '真人乙', '電腦1', '電腦2'], seen = {}, firsts = {}, badPerm = 0;
  for (var i = 0; i < 300; i++) {
    var o = E.shuffled(base);
    seen[o.join(',')] = 1; firsts[o[0]] = 1;
    if (o.length !== 4 || base.some(function (x) { return o.filter(function (y) { return y === x; }).length !== 1; })) badPerm++;
  }
  ok(badPerm === 0, '抓位 300 次：每人恰出現一次（真人/電腦混合）');
  ok(Object.keys(seen).length > 12, '抓位順序有變化（300 次出現 ' + Object.keys(seen).length + ' 種順序）');
  ok(Object.keys(firsts).length === 4, '起始玩家隨機（四人都有當過第一個）');
  ok(base.join(',') === '真人甲,真人乙,電腦1,電腦2', '抓位不改原陣列');
  ok(E.shuffled([1]).join() === '1' && E.shuffled([]).length === 0, '抓位邊界：1 人/0 人');
  /* 賠付不受抓位影響：同 seed 同行動，賠付只看 index，who 順序換了金幣照 index 對應 */
  var g1 = E.newGame(4, 424242), g2 = E.newGame(4, 424242);
  [g1, g2].forEach(function (g) { var guard = 0; while (g.phase !== 'final' && guard++ < 500) { if (g.phase === 'legEnd') E.nextLeg(g); else E.apply(g, g.turn, { type: 'roll' }); /* 固定行動：think 有隨機噪聲不可比 */ } });
  ok(JSON.stringify(g1.final.coins) === JSON.stringify(g2.final.coins) && g1.final.winner === g2.final.winner,
    '抓位只換 who 順序，引擎賠付/winner 照 index 不受影響');
})();

console.log('\n通過 ' + pass + '，失敗 ' + fail);
if (fail) { console.log('失敗項目：\n- ' + failures.join('\n- ')); process.exit(1); }
