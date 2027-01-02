#!/usr/bin/env node
/* 地產大亨實際操作測試：Chrome 模擬手機按畫面按鈕玩。
   用法：node tests/richman-online.js [all|cardfx|prefcount|threefour|twoplayer|layout|flash|rounds|pickdice|rbgod|cash|solo|resume|duo|spec|drop|heir|count|invite|hall|maps|shots|trap|tileinfo|pinch|fixmove]
   CHROME=... SHOTS=資料夾 存截圖。連線本機假 MQTT（仿 camel-online，require banqi-online 共用），時間加速。 */
'use strict';
var T = require('./banqi-online.js'), WHAT = process.argv[2] || 'all', bad = 0, total = 0, until = T.until, sleep = T.sleep;
function ok(c, name, more) { total++; console.log((c ? '  ✓ ' : '  ✗ ') + name + (c || more == null ? '' : ' — ' + JSON.stringify(more).slice(0, 700))); if (!c) bad++; return !!c; }
function helper() {
  var $ = function (i) { return document.getElementById(i); }, vis = function (e) { return !!e && e.offsetParent !== null; };
  window.__acts = [];
  window.D = {
    i: function () { var n = RichmanNet.state, v = n.v || {};
      return { screen: __mjPerf.state.screen, mode: n.mode, phase: n.phase, gp: v.phase, round: v.round, rounds: v.rounds,
        ply: v.ply, turn: v.turn, me: n.me, tiles: v.tiles ? v.tiles.length : 0, playerCount: v.playerCount || n.playerCount,
        cash: v.players ? v.players.map(function (p) { return p.cash; }) : [],
        pos: v.players ? v.players.map(function (p) { return p.pos; }) : [],
        owners: v.tiles ? v.tiles.map(function (t) { return t.owner + ':' + t.level; }).join(',') : '',
        pending: v.pending ? v.pending.kind + '@' + v.pending.tile : '',
        winner: v.winner, standings: v.standings ? v.standings.map(function (r) { return r.name + ':' + r.total; }) : null,
        who: n.who.map(function (w) { return { name: w.name, ai: w.ai || 0, off: !!w.off, takeover: !!w.takeover }; }),
        seats: n.seats.map(function (s) { return { name: s.name, on: !!s.on, spec: !!s.spec, auto: !!s.auto }; }),
        joined: n.joined, host: RichmanNet.isHost(), roomName: n.roomName, anim: !!(Richman.debug().anim || Richman.debug().police || Richman.debug().ambulance || Richman.debug().diceShown || Richman.debug().evCard || Richman.debug().cardFx || Richman.debug().animQueue.length),
        jail: v.players ? v.players.map(function (p) { return p.jail; }) : [],
        police: Richman.debug().police ? { phase: Richman.debug().police.phase, seat: Richman.debug().police.seat, x: Math.round(Richman.debug().police.x) } : null,
        car: (function () { var e = document.getElementById('rm-police-car'); if (!e) return null; var r = e.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), cls: e.className }; })(),
        evcard: (document.querySelector('.rm-evcard') || {}).textContent || '', dice: (document.querySelector('.rm-dicewrap') || {}).textContent || '',
        myCards: v.players && n.me >= 0 ? v.players[n.me].cards : null,
        otherCards: v.players ? v.players.map(function (p, i) { return i === n.me ? 'me' : p.cards; }) : [],
        cardCounts: v.players ? v.players.map(function (p) { return p.cardCount; }) : [],
        gods: v.players ? v.players.map(function (p) { return p.god ? p.god.type + ':' + p.god.left : ''; }) : [],
        left: RichmanNet.left(), turnSecs: n.turnSecs, diceCount: n.diceCount, gDice: v.diceCount, pick: Richman.debug().pick,
        priceMult: n.priceMult, gPriceMult: v.priceMult, godsEnabled: n.godsEnabled, gGodsEnabled: v.godsEnabled, actionOpen: Richman.debug().actionOpen,
        countText: (document.querySelector('[data-rm-count]') || {}).textContent || '',
        takeoverBtns: [].slice.call(document.querySelectorAll('[data-rm="takeover"]')).filter(vis).map(function (b) { return Number(b.dataset.v); }),
        rollDisabled: (function () { var b = document.querySelector('[data-rm="roll"]'); return b ? !!b.disabled : null; })(),
        toast: (document.querySelector('.rm-toast') || {}).textContent || '',
        panel: vis($('rm-panel')) ? $('rm-panel').innerText.replace(/\s+/g, ' ').slice(0, 500) : '',
        root: $('rm-root') ? $('rm-root').innerText.replace(/\s+/g, ' ').slice(0, 400) : '', errs: __errs.slice() }; },
    press: function (a, v) { var find = function () { return [].slice.call(document.querySelectorAll('[data-rm="' + a + '"]')).filter(function (x) { return vis(x) && !x.disabled && (v == null || x.dataset.v === String(v)); })[0]; };
      var b = find();
      if (!b) { var fab = document.querySelector('[data-rm="action-open"]'); if (fab && vis(fab)) { fab.click(); b = find(); } } // 操作收在行動鈕裡：先展開再按
      if (!b) return false; b.click(); return true; },
    has: function (a, v) { return [].slice.call(document.querySelectorAll('[data-rm="' + a + '"]')).some(function (x) { return vis(x) && (v == null || x.dataset.v === String(v)); }); },
    /* 房間清單裡挑房主名字對的那間（避免加入別的情境留下的房） */
    joinHost: function (hostName) {
      var btns = [].slice.call(document.querySelectorAll('[data-rm="join"]')).filter(vis);
      var b = btns.filter(function (x) { var row = x.parentElement; return row && row.innerText.indexOf(hostName) >= 0; })[0] || (btns.length === 1 ? btns[0] : null);
      if (!b) return false; b.click(); return true;
    },
    canTake: function (seat) { return RichmanNet.canTakeover(seat); },
    /* 照畫面走一步：待買/待蓋留一點現金才買，其餘擲骰/服刑/結束（監獄不能保釋） */
    step: function () {
      var n = RichmanNet.state, v = n.v;
      if (!v || n.phase !== 'playing' || v.turn !== n.me || n.me < 0 || RichmanNet.auto() || Richman.debug().anim) return false;
      var me = v.players[n.me]; if (!me || me.bankrupt) return false;
      var act = null;
      if (v.pending && v.pending.kind === 'bankPass') {
        var bb = document.querySelector('[data-rm="bank-pass"][data-op="none"]');
        if (bb && vis(bb) && !bb.disabled) { bb.click(); __acts.push('bank-none'); return 'bank-none'; }
        return false;
      } else if (v.pending) {
        var t = v.tiles[v.pending.tile], cost = v.pending.kind === 'buy' ? t.price : v.pending.cost;
        act = v.pending.kind === 'buy' || v.pending.kind === 'upgrade'
          ? (me.cash >= cost + 800 ? (v.pending.kind === 'buy' ? 'buy' : 'upgrade') : 'decline') : 'decline';
      } else if (v.phase === 'roll') {
        if (me.jail > 0 && me.cards && me.cards.indexOf('pardon') >= 0) act = 'pardon';
        else act = 'roll'; // 監獄服刑一回合，不能保釋
      } else act = 'end';
      if (D.press(act)) { __acts.push(act); return act; }
      return false;
    },
    fit: function () { var out = [], W = innerWidth, H = innerHeight;
      [].slice.call(document.querySelectorAll('#richman button')).forEach(function (b) { if (!vis(b)) return; var q = b.getBoundingClientRect();
        if (q.left < -1 || q.right > W + 1 || q.bottom > H + 1 || q.top < -1) out.push('按鈕超出 ' + b.textContent.slice(0, 12) + [q.left, q.top, q.right, q.bottom].map(Math.round)); });
      var map = document.querySelector('.rm-mapwrap');
      if (map && vis(map)) { var r = map.getBoundingClientRect();
        if (r.left < -1 || r.right > W + 1 || r.top < -1 || r.bottom > H + 1) out.push('地圖超出 ' + [r.left, r.top, r.right, r.bottom].map(Math.round)); }
      var img = document.querySelector('.rm-mapimg');
      var tiles = [].slice.call(document.querySelectorAll('.rm-tile')), pawns = [].slice.call(document.querySelectorAll('.rm-pawn'));
      tiles.forEach(function (t, idx) { var q = t.getBoundingClientRect();
        if (q.width < 8 || q.height < 8) out.push('格子太小 ' + idx); });
      pawns.forEach(function (p) { if (p.classList.contains('rm-pawn-moving')) return;
        var q = p.getBoundingClientRect(), tile = p.parentElement.getBoundingClientRect();
        var cx = q.left + q.width / 2, cy = q.bottom;
        if (cx < tile.left - 26 || cx > tile.right + 26 || cy < tile.top - 30 || cy > tile.bottom + 30) out.push('棋子不在格子附近 ' + p.textContent.slice(0, 8)); });
      return { out: out, tiles: tiles.length, pawns: pawns.length, imgOk: !!(img && img.complete && img.naturalWidth > 0) };
    }
  };
}
async function phone(mk, name, k, enterRichman) {
  var P = await mk(name, 390, 780, k || 20, true); P.name = name;
  await P.pre('(' + helper + ')()');
  P.i = function () { return P.ev('D.i()'); }; P.do = function (f) { return P.ev('D.' + f); };
  P.enter = async function () { await until(function () { return P.ev('__mjPerf.state.screen==="hall"'); }, 9000);
    await P.ev('document.getElementById("btn-enter-richman").scrollIntoView();document.getElementById("btn-enter-richman").click()');
    await until(function () { return P.ev('__mjPerf.state.screen==="richman"'); }, 9000); };
  P.toHall = async function () { /* 輸入名字進大廳：初始化慢時重試，避免名字沒填進去變「家人」 */
    await until(async function () {
      if (await P.ev('__mjPerf.state.screen==="hall"')) return true;
      if (await P.ev('!!document.getElementById("btn-enter-hall") && document.getElementById("btn-enter-hall").offsetParent!==null'))
        await P.ev('__T.enter(' + JSON.stringify(name) + ')');
      return null;
    }, 20000);
  };
  P.reenter = async function () { await P.go(); await P.toHall(); await P.enter(); };
  await P.go(); await P.toHall();
  if (enterRichman !== false) await P.enter();
  return P;
}
function all(ps, f) { return Promise.all(ps.map(f)); }
function infos(ps) { return all(ps, function (p) { return p.i(); }); }
async function play(ps, cond, ms, wrong) {
  return until(async function () {
    var is = await infos(ps), x = await cond(is); if (x) return x;
    if (wrong) is.forEach(function (a) { is.forEach(function (b) {
      var ka = [a.round, a.ply, a.turn, a.gp, a.pending].join('/'), kb = [b.round, b.ply, b.turn, b.gp, b.pending].join('/');
      if (a.ply != null && ka === kb && JSON.stringify([a.cash, a.pos, a.owners]) !== JSON.stringify([b.cash, b.pos, b.owners]))
        wrong.push('畫面不同步 ' + ka);
    }); });
    await all(ps, function (p) { return p.do('step()'); }); return null;
  }, ms || 120000);
}
async function clean(ps, tag) { for (var p of ps) { var i = await p.i(); ok(i.errs && !i.errs.length, tag + p.name + ' 沒有程式錯誤', i.errs); } }
function masked(i) { return i.otherCards.every(function (c) { return c === 'me' || Array.isArray(c); }); } // 卡片全公開
async function createRoom(A, players, secs) {
  await A.do('press("rooms")'); await A.do('press("create")');
  await until(async function () { return (await A.i()).host; });
  if (players) await A.do('press("room-players",' + players + ')');
  if (secs !== undefined) await A.do('press("room-secs",' + secs + ')');
  await sleep(200);
}
async function joinRoom(P, hostName) {
  await P.do('press("rooms")');
  return until(function () { return P.ev('D.joinHost(' + JSON.stringify(hostName) + ')'); }, 15000);
}
async function leaveGame(P) { /* 選單 → 離開（連線中要按兩次確認） */
  await P.do('press("menu")'); await sleep(200);
  await P.do('press("hall")'); await sleep(200);
  await P.do('press("hall")');
  return until(async function () { return (await P.i()).screen === 'hall'; }, 8000);
}

/* ---------- solo 完整一局 ---------- */
async function solo(mk) {
  var tag = 'solo：', P = await phone(mk, '單人甲', 20), wrong = [];
  ok(await P.do('press("setup")'), tag + '進設定');
  await P.do('press("pref-players",2)');
  await P.ev('(function(){var i=document.querySelector("[data-rm-rounds]");i.value="5";i.dispatchEvent(new Event("change",{bubbles:true}))})()'); await sleep(200);
  ok(await P.do('press("solo")'), tag + '開始');
  ok(await until(async function () { var i = await P.i(); return i.phase === 'playing' && i.tiles === 16; }), tag + '開局 16 格', await P.i());
  await until(async function () { var i = await P.i(); return i.turn === i.me && !i.anim; }, 30000);
  var fit = await P.do('fit()');
  ok(fit && !fit.out.length && fit.tiles === 16 && fit.pawns === 2 && fit.imgOk, tag + '版面：16 格、2 棋子（你＋1 電腦）、地圖素材載入、按鈕不超出', fit);
  ok(masked(await P.i()), tag + '別人卡片公開');
  var done = await play([P], function (is) { return is[0].phase === 'over' && is[0].gp === 'over' && is[0].standings; }, 300000, wrong);
  ok(!!done, tag + '完整一局到結算', await P.i());
  var i = await P.i();
  ok(i.standings && i.standings.length === 2 && i.winner >= 0, tag + '結算名次 2 人、冠軍 seat=' + i.winner, i.standings);
  var acts = await P.ev('__acts');
  ok(acts.length > 10 && acts.indexOf('roll') >= 0, tag + '我實際行動 ' + acts.length + ' 次（' + acts.slice(0, 20).join(',') + '…）');
  /* 結算揭曉：逐位公佈到全部公開 */
  await until(async function () { return !(await P.i()).anim; }, 15000); await sleep(300);
  ok(await P.do('press("reveal-next")'), tag + '揭曉公佈下一位');
  await sleep(200); await P.shot('solo-settle-reveal');
  ok(await P.do('press("reveal-all")'), tag + '揭曉全部公開');
  await sleep(300);
  var root = (await P.i()).root;
  ok(/贏了/.test(root) && /再來一局/.test(root), tag + '冠軍公佈＋再來一局按鈕', root.slice(0, 160));
  ok(await P.do('press("again")'), tag + '再來一局');
  ok(await until(async function () { var x = await P.i(); return x.phase === 'playing' && x.round === 1; }), tag + '新局開始');
  await clean([P], tag);
}

/* ---------- solo 存檔續玩 ---------- */
async function resume(mk) {
  var tag = '續玩：', P = await phone(mk, '續玩甲', 20);
  await P.do('press("setup")'); await P.do('press("pref-players",3)'); await P.do('press("solo")');
  ok(await until(async function () { var i = await P.i(); return i.phase === 'playing' && i.tiles === 24; }), tag + '開局 24 格');
  ok(await play([P], function (is) { return is[0].ply >= 4 && is[0].turn === is[0].me && !is[0].anim; }, 120000), tag + '打到我的回合（ply>=4）', await P.i());
  var before = await P.i();
  await P.reenter();
  ok(await until(function () { return P.do('has("resume")'); }, 9000), tag + '重新整理後有「繼續上一局」');
  ok(await P.do('press("resume")'), tag + '按繼續上一局');
  ok(await until(async function () { var i = await P.i(); return i.phase === 'playing' && i.tiles === 24; }), tag + '回到局面');
  var after = await P.i();
  ok(after.round === before.round && after.ply === before.ply && after.me === before.me &&
     after.pos[after.me] === before.pos[before.me] && after.cash[after.me] === before.cash[before.me] &&
     after.owners === before.owners,
     tag + '局面一致（回合/ply/位置/現金/地產）', { before: [before.round, before.ply, before.pos, before.cash], after: [after.round, after.ply, after.pos, after.cash] });
  ok(masked(after) && Array.isArray(after.myCards), tag + '續玩後卡片公開正確');
  var ply = after.ply;
  ok(await play([P], function (is) { return is[0].ply > ply; }, 90000), tag + '續玩後能繼續推進');
  await clean([P], tag);
}

/* ---------- 雙人連線 ---------- */
async function duo(mk) {
  var tag = '雙人：', A = await phone(mk, '雙人房主', 20), B = await phone(mk, '雙人客人', 20), ps = [A, B], wrong = [];
  await createRoom(A, 2, 0);
  ok(await joinRoom(B, '雙人房主'), tag + '客人找到房間加入');
  ok(await until(async function () { return (await infos(ps)).every(function (x) { return x.joined && x.seats.length === 2; }); }), tag + '兩人同房');
  ok(await A.do('press("net-start")'), tag + '房主開始');
  ok(await until(async function () { return (await infos(ps)).every(function (x) { return x.phase === 'playing' && x.tiles === 16 && x.me >= 0; }); }), tag + '雙人開局 16 格', await infos(ps));
  var diceIs = await infos(ps);
  ok(diceIs.every(function (x) { return x.diceCount === 1 && x.gDice === 1; }), tag + '2 人房預設 1 顆骰子、客人跟房主', diceIs.map(function (x) { return x.diceCount; }));
  var is0 = await infos(ps);
  ok(is0[0].me !== is0[1].me && is0[0].host && !is0[1].host, tag + '座位不同、只有房主是 host', is0.map(function (x) { return x.me; }));
  ok(is0.every(masked) && is0.every(function (x) { return Array.isArray(x.myCards); }), tag + '兩邊都看得到公開卡片');
  ok(await play(ps, function (is) { return is[0].ply >= 8; }, 180000, wrong), tag + '雙人推進到 ply>=8', await infos(ps));
  ok(!wrong.length, tag + '兩支手機畫面同步', wrong.slice(0, 2));
  var is1 = await infos(ps);
  ok(is1.every(masked), tag + '推進後卡片仍公開');
  ok(Math.abs(is1[0].ply - is1[1].ply) <= 1, tag + 'ply 同步（差<=1）', is1.map(function (x) { return x.ply; }));
  await clean(ps, tag);
  await leaveGame(B); await leaveGame(A);
}

/* ---------- 觀戰接管 ---------- */
async function spec(mk) {
  var tag = '觀戰：', A = await phone(mk, '觀戰房主', 8), B = await phone(mk, '觀戰客人', 8), C = await phone(mk, '觀戰路人', 8);
  await createRoom(A, 4, 0); /* 4 人房：2 真人＋2 電腦，才有電腦位置可接管 */
  await joinRoom(B, '觀戰房主');
  await until(async function () { return (await infos([A, B])).every(function (x) { return x.joined && x.seats.length === 2; }); });
  await A.do('press("net-start")');
  await until(async function () { return (await infos([A, B])).every(function (x) { return x.phase === 'playing'; }); });
  await play([A, B], function (is) { return is[0].ply >= 2; }, 90000);
  ok(await joinRoom(C, '觀戰房主'), tag + '第三人進已開始房間');
  var specJoined = await until(async function () { var i = await C.i(); return i.joined && i.me === -1 && i.phase === 'playing'; });
  if (!specJoined) await C.shot('spec-join-fail');
  ok(specJoined, tag + '觀戰 me=-1', await C.i());
  await sleep(300); /* 接管按鈕在地圖中間按鈕組 */
  var ci = await C.i();
  ok(ci.otherCards.every(function (c) { return Array.isArray(c); }), tag + '觀戰全員卡片公開', ci.otherCards);
  ok(ci.takeoverBtns.length >= 1 && ci.takeoverBtns.every(function (s) { return ci.who[s].ai > 0; }), tag + '接管按鈕只有電腦位置 ' + ci.takeoverBtns, ci.who);
  await sleep(300); await C.shot('spec-spectate');
  var seat = ci.takeoverBtns[0], origName = ci.who[seat].name;
  ok(await C.do('press("takeover",' + seat + ')'), tag + '按接管電腦 seat=' + seat);
  ok(await until(async function () { var i = await C.i(); return i.me === seat; }), tag + '接管成功上場', await C.i());
  ok(await until(async function () { var i = await A.i(); return i.who[seat].name === '觀戰路人' && i.who[seat].takeover; }), tag + '房主畫面名字換成接管者', (await A.i()).who);
  var ply = (await A.i()).ply;
  ok(await play([A, B, C], function (is) { return is[0].ply > ply + 1; }, 90000), tag + '接管後能繼續玩');
  ok(masked(await C.i()), tag + '接管後卡片公開');
  /* 接管者離開 → 換回原電腦 */
  ok(await leaveGame(C), tag + '接管者離開回大廳');
  ok(await until(async function () { var i = await A.i(); return i.who[seat].ai > 0 && i.who[seat].name === origName && !i.who[seat].takeover; }, 10000),
     tag + '離開後換回原電腦 ' + origName, (await A.i()).who);
  /* 真人斷線代打位置不可接管 */
  var Dp = await phone(mk, '觀戰路人二', 8);
  ok(await joinRoom(Dp, '觀戰房主'), tag + '第四人進房觀戰');
  await until(async function () { var i = await Dp.i(); return i.joined && i.me === -1; });
  var bSeat = (await B.i()).me;
  await B.ev('__T.net(false)');
  ok(await until(async function () { var i = await A.i(); var s = i.seats.filter(function (x) { return x.name === '觀戰客人'; })[0]; return s && !s.on; }, 12000),
     tag + '客人斷線房主看得到', (await A.i()).seats);
  var di = await Dp.i();
  ok(di.takeoverBtns.indexOf(bSeat) < 0, tag + '斷線真人位置沒有接管按鈕', { btns: di.takeoverBtns, bSeat: bSeat, who: di.who });
  ok(!(await Dp.do('canTake(' + bSeat + ')')), tag + 'canTakeover(斷線真人)=false');
  await Dp.ev('RichmanNet.takeover(' + bSeat + ')'); await sleep(700);
  var ai2 = await A.i();
  ok(ai2.who[bSeat].name === '觀戰客人' && !ai2.who[bSeat].takeover, tag + '硬送接管請求被房主拒絕', ai2.who);
  await B.ev('__T.net(true)');
  ok(await until(async function () { var i = await B.i(); return i.joined && i.me === bSeat; }, 12000), tag + '斷線真人重連拿回位置', await B.i());
  /* 觀戰者仍可接管電腦 */
  await sleep(300); /* 接管按鈕在地圖中間按鈕組 */
  var di2 = await Dp.i();
  if (di2.takeoverBtns.length) {
    await Dp.do('press("takeover",' + di2.takeoverBtns[0] + ')');
    ok(await until(async function () { return (await Dp.i()).me >= 0; }), tag + '觀戰者接管電腦成功');
  } else ok(false, tag + '觀戰者接管電腦成功（沒有按鈕）', di2);
  await clean([A, B, Dp], tag);
  await leaveGame(Dp); await leaveGame(B); await leaveGame(A);
}

/* ---------- 客人斷線代打＋重連 ---------- */
async function drop(mk) {
  var tag = '斷線：', A = await phone(mk, '斷線房主', 8), B = await phone(mk, '斷線客人', 8);
  await createRoom(A, 2, 0);
  await joinRoom(B, '斷線房主');
  await until(async function () { return (await infos([A, B])).every(function (x) { return x.joined && x.seats.length === 2; }); });
  await A.do('press("net-start")');
  await until(async function () { return (await infos([A, B])).every(function (x) { return x.phase === 'playing'; }); });
  await play([A, B], function (is) { return is[0].ply >= 2; }, 90000);
  var bSeat = (await B.i()).me;
  await B.ev('__T.net(false)');
  ok(await until(async function () { var i = await A.i(); var s = i.seats.filter(function (x) { return x.name === '斷線客人'; })[0]; return s && !s.on; }, 12000),
     tag + '房主看到客人斷線', (await A.i()).seats); await A.ev('window.__m=setInterval(function(){var b=document.querySelector("#wait-box .wait-more");if(b&&b.offsetHeight)b.click()},150)'); 
  var ply = (await A.i()).ply;
  ok(await play([A], function (is) { return is[0].ply >= ply + 3 || is[0].phase === 'over'; }, 90000),
     tag + '房主按不等了，電腦代打、牌局不卡住（ply ' + ply + '→' + (await A.i()).ply + '）'); await A.ev('clearInterval(window.__m)'); 
  await B.ev('__T.net(true)');
  ok(await until(async function () { var is = await infos([A, B]); return is[1].joined && is[1].me === bSeat && Math.abs(is[0].ply - is[1].ply) <= 1; }, 15000),
     tag + '重連拿回原位置並同步', await infos([A, B]));
  ok(masked(await B.i()), tag + '重連後卡片公開');
  var ply2 = (await A.i()).ply;
  ok(await play([A, B], function (is) { return is[0].ply > ply2 + 1; }, 90000), tag + '重連後能繼續玩');
  await clean([A, B], tag);
  await leaveGame(B); await leaveGame(A);
}

/* ---------- 房主斷線換房主 ---------- */
async function heir(mk) {
  var tag = '換房主：', A = await phone(mk, '舊房主', 8), B = await phone(mk, '新房主', 8);
  await createRoom(A, 2, 0);
  await joinRoom(B, '舊房主');
  await until(async function () { return (await infos([A, B])).every(function (x) { return x.joined && x.seats.length === 2; }); });
  await A.do('press("net-start")');
  await until(async function () { return (await infos([A, B])).every(function (x) { return x.phase === 'playing'; }); });
  await play([A, B], function (is) { return is[0].ply >= 2; }, 90000);
  var before = await B.i();
  await A.ev('__T.net(false)');
  ok(await until(async function () { var i = await B.i(); return i.host && i.joined && i.phase === 'playing'; }, 40000),
     tag + '房主斷線後客人接手當房主', await B.i());
  var bi = await B.i(); await B.ev('window.__m=setInterval(function(){var b=document.querySelector("#wait-box .wait-more");if(b&&b.offsetHeight)b.click()},150)'); 
  ok(bi.ply >= before.ply && bi.tiles === 16 && bi.me === before.me, tag + '接手後局面保留（ply ' + before.ply + '→' + bi.ply + '）');
  ok(await play([B], function (is) { return is[0].ply > bi.ply + 1 || is[0].phase === 'over'; }, 90000),
     tag + '新房主按不等了，牌局繼續（舊房主位置代打）'); await B.ev('clearInterval(window.__m)'); 
  await A.ev('__T.net(true)');
  ok(await until(async function () { var i = await A.i(); return i.joined && !i.host && i.me >= 0 && i.phase === 'playing'; }, 20000),
     tag + '舊房主回來變一般玩家拿回位置', await A.i());
  var ply = (await B.i()).ply;
  ok(await play([A, B], function (is) { return is[1].ply > ply + 1; }, 90000), tag + '舊房主回來後能繼續玩');
  await clean([A, B], tag);
  await leaveGame(A); await leaveGame(B);
}

/* ---------- 倒數超時 auto ---------- */
async function count(mk) {
  var tag = '倒數：', A = await phone(mk, '倒數房主', 8), B = await phone(mk, '倒數客人', 8), ps = [A, B];
  await createRoom(A, 2, 30);
  await joinRoom(B, '倒數房主');
  await until(async function () { return (await infos(ps)).every(function (x) { return x.joined && x.seats.length === 2; }); });
  await A.do('press("net-start")');
  ok(await until(async function () { return (await infos(ps)).every(function (x) { return x.phase === 'playing' && x.turnSecs === 30; }); }), tag + '開局每回合 30 秒');
  /* 先正常打到某個真人回合開始（phase=roll），然後完全不按，等超時 auto */
  var humanTurn = await play(ps, function (is) {
    var t = is[0].turn; return (t === is[0].me || t === is[1].me) && is[0].gp === 'roll' && !is[0].anim ? is[0] : null;
  }, 90000);
  ok(!!humanTurn, tag + '輪到真人擲骰', await A.i());
  var start = await A.i(), sawCount = false;
  var advanced = await until(async function () {
    var i = await A.i();
    if (i.left > 0 && /^[0-9]+$/.test(i.countText)) sawCount = true;
    return i.ply > start.ply || i.turn !== start.turn ? i : null;
  }, 60000);
  ok(sawCount, tag + '倒數秒數有顯示（left>0、畫面數字）');
  ok(!!advanced, tag + '真人超時不按，auto 代打推進（ply ' + start.ply + '→' + (advanced && advanced.ply) + '）', await A.i());
  await clean(ps, tag);
  await leaveGame(B); await leaveGame(A);
}

/* ---------- 邀請面板 ---------- */
async function invite(mk) {
  var tag = '邀請：', A = await phone(mk, '邀請房主', 12);
  await createRoom(A, 2, 0);
  var roomName = (await A.i()).roomName;
  ok(await A.do('press("invite")'), tag + '開邀請面板');
  await sleep(300); await A.shot('invite-panel');
  var txt = await A.ev('document.querySelector("#rm-panel textarea") ? document.querySelector("#rm-panel textarea").value : ""');
  ok(/--game richman/.test(txt) && /地產大亨/.test(txt), tag + '提示詞含遊戲代號與名稱', txt.slice(0, 200));
  ok(txt.indexOf('房主：邀請房主') >= 0 && txt.indexOf('房間名稱：' + roomName) >= 0, tag + '提示詞帶房主與房間名稱（' + roomName + '）', txt.slice(0, 200));
  ok(/--pace (fast|serious)/.test(txt), tag + '提示詞帶 --pace');
  var paceBtns = await A.ev('[].slice.call(document.querySelectorAll("[data-pace]")).map(function(b){return b.dataset.pace})');
  ok(Array.isArray(paceBtns) && paceBtns.indexOf('fast') >= 0 && paceBtns.indexOf('serious') >= 0, tag + '快速/認真切換鈕都在', paceBtns);
  await A.ev('document.querySelector("[data-pace=serious]").click()'); await sleep(250);
  var txt2 = await A.ev('document.querySelector("#rm-panel textarea").value');
  ok(/--pace serious/.test(txt2) && /認真/.test(txt2), tag + '切認真後提示詞更新', txt2.slice(0, 160));
  await A.ev('document.querySelector("[data-pace=fast]").click()'); await sleep(250);
  var txt3 = await A.ev('document.querySelector("#rm-panel textarea").value');
  ok(/--pace fast/.test(txt3) && /快速/.test(txt3), tag + '切回快速後提示詞更新');
  ok(await A.do('has("copy-invite")'), tag + '複製提示詞按鈕在');
  ok(await A.do('press("invite-back")'), tag + '回到房間');
  ok(await until(function () { return A.do('has("net-start")'); }), tag + '等待房畫面恢復');
  await clean([A], tag);
  await leaveGame(A);
}

/* ---------- 大廳卡片＋排行榜 ---------- */
async function hall(mk) {
  var tag = '大廳：', P = await phone(mk, '大廳甲', 8, false);
  await until(function () { return P.ev('__mjPerf.state.screen==="hall"'); }, 9000);
  var card = await P.ev('(function(){var b=document.getElementById("btn-enter-richman");b.scrollIntoView({block:"center"});' +
    'var c=b.closest(".hall-game-card"),q=c.getBoundingClientRect(),r=b.getBoundingClientRect();' +
    'return {text:c.innerText.replace(/\\s+/g," "),inView:q.left>=-1&&q.right<=innerWidth+1,btn:r.width>40&&r.height>30}})()');
  ok(card && /地產大亨/.test(card.text) && /2～4 人/.test(card.text) && card.inView && card.btn, tag + '地產大亨卡片完整可按', card);
  await sleep(300); await P.shot('hall-card');
  await P.ev('document.getElementById("btn-hall-leaderboard").scrollIntoView({block:"center"});document.getElementById("btn-hall-leaderboard").click()');
  ok(await until(function () { return P.ev('!document.getElementById("lb-overlay").classList.contains("hidden")'); }), tag + '排行榜打開');
  ok(await P.ev('!!document.querySelector("[data-lb-game=richman]")'), tag + '有地產頁籤');
  await P.ev('document.querySelector("[data-lb-game=richman]").click()'); await sleep(600);
  var lb = await P.ev('(function(){var o=document.getElementById("lb-overlay");return {text:o.innerText.replace(/\\s+/g," ").slice(0,400),' +
    'on:document.querySelector("[data-lb-game=richman]").classList.contains("on"),' +
    'types:[].slice.call(o.querySelectorAll("[data-lb-type]")).map(function(b){return b.dataset.lbType})}})()');
  ok(lb && lb.on && /地產/.test(lb.text), tag + '切到地產榜', lb);
  ok(lb && ['all', 'human', 'solo'].every(function (t) { return lb.types.indexOf(t) >= 0; }), tag + '全部/跟家人玩/自己跟電腦篩選都在', lb && lb.types);
  await P.ev('document.querySelector("[data-lb-type=solo]").click()'); await sleep(400);
  ok(await P.ev('document.querySelector("[data-lb-type=solo]").classList.contains("on")'), tag + '篩選可切自己跟電腦');
  await P.shot('leaderboard-richman');
  await P.ev('document.getElementById("lb-back").click()'); await sleep(300);
  ok(await P.ev('document.getElementById("lb-overlay").classList.contains("hidden")'), tag + '排行榜可關閉');
  /* 進地產大亨首頁＋遊戲內排行榜 */
  await P.enter();
  ok(await until(function () { return P.do('has("rooms")'); }), tag + '進地產大亨首頁（連線/單人）');
  ok(await P.do('press("board")'), tag + '遊戲內排行榜');
  await sleep(600);
  var panel = (await P.i()).panel;
  ok(/地產大亨排行榜/.test(panel) && /跟家人/.test(panel) && /自己玩/.test(panel), tag + '遊戲內地產榜頁籤', panel.slice(0, 200));
  await P.do('press("lb-type","human")'); await sleep(300);
  ok(/地產大亨排行榜/.test((await P.i()).panel), tag + '遊戲內篩選可切換');
  await P.do('press("close")');
  await clean([P], tag);
}

/* ---------- 2/3/4 人地圖 ---------- */
async function maps(mk) {
  var tag = '地圖：', P = await phone(mk, '地圖甲', 20);
  var cases = [[2, 16], [3, 24], [4, 32]];
  for (var c of cases) {
    await P.do('press("setup")');
    await P.do('press("pref-players",' + c[0] + ')');
    ok(await P.do('press("solo")'), tag + c[0] + ' 人開始');
    ok(await until(async function () { var i = await P.i(); return i.phase === 'playing' && i.tiles === c[1] && i.playerCount === c[0]; }, 15000),
       tag + c[0] + ' 人地圖 ' + c[1] + ' 格開局', await P.i());
    await until(async function () { return (await P.do('fit()')).imgOk; }, 10000);
    await sleep(300);
    var fit = await P.do('fit()');
    ok(fit && !fit.out.length && fit.tiles === c[1] && fit.pawns === c[0] && fit.imgOk,
       tag + c[0] + ' 人版面：格子/棋子/素材/不超出', fit);
    var landInfo = await P.ev('(function(){var v=RichmanNet.state.v;var counts={};v.tiles.forEach(function(t){counts[t.type]=(counts[t.type]||0)+1});' +
      'var els=[].slice.call(document.querySelectorAll(".rm-tile"));var cs=els.map(function(e){var r=e.getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2,w:r.width,h:r.height}});' +
      'var ds=cs.map(function(a,i){var b=cs[(i+1)%cs.length];return Math.hypot(a.x-b.x,a.y-b.y)});' +
      'var wrap=document.querySelector(".rm-mapwrap").getBoundingClientRect();' +
      'return {counts:counts,ratio:Math.max.apply(null,ds)/Math.min.apply(null,ds),labels:document.getElementById("rm-root").innerText,' +
      'wrap:{w:wrap.width,h:wrap.height,bottom:wrap.bottom,top:wrap.top},vh:innerHeight,tileW:cs[0].w,tileH:cs[0].h,' +
      'allIn:cs.every(function(c){return c.x>=wrap.left&&c.x<=wrap.right&&c.y>=wrap.top&&c.y<=wrap.bottom}),map:document.querySelector(".rm-map").getBoundingClientRect().toJSON(),dbg:Richman.debug().map};})()');
    ok(landInfo.counts.land === {2:12,3:20,4:28}[c[0]] && landInfo.counts.chance === 1 && landInfo.counts.fate === 1 && !landInfo.counts.bank && !landInfo.counts.card && !landInfo.counts.crash && !landInfo.counts.tax,
       tag + c[0] + ' 人土地 ' + landInfo.counts.land + ' 塊、機會命運各一格、預設無銀行', landInfo.counts);
    ok(landInfo.wrap.h > landInfo.wrap.w && landInfo.allIn && landInfo.wrap.bottom > landInfo.vh - 24 && Math.abs(landInfo.map.height-landInfo.wrap.h)<10 && Math.abs(landInfo.map.top-landInfo.wrap.top)<10,
       tag + c[0] + ' 人直向長方形滿屏到最下方、一屏看完整圈', {wrap:landInfo.wrap,map:landInfo.map,dbg:landInfo.dbg,allIn:landInfo.allIn,vh:landInfo.vh});
    ok(landInfo.tileW >= 48 && landInfo.tileH >= 40, tag + c[0] + ' 人格子大小可讀 ' + Math.round(landInfo.tileW) + 'x' + Math.round(landInfo.tileH), landInfo);
    ok(!/稅務局|卡片格/.test(landInfo.labels), tag + c[0] + ' 人畫面無已移除格標籤');
    await P.shot('map-' + c[0] + 'p');
    ok(await leaveGame(P), tag + c[0] + ' 人離開回大廳');
    await P.enter();
    await until(function () { return P.do('has("setup")'); });
  }
  await clean([P], tag);
}

/* ---------- 截圖（滿載局面） ---------- */
async function shots(mk) {
  var tag = '截圖：', P = await phone(mk, '隆隆', 1, false);
  await until(function () { return P.ev('__mjPerf.state.screen==="hall"'); }, 9000);
  await P.ev('document.getElementById("btn-enter-richman").scrollIntoView({block:"center"})');
  await sleep(400); await P.shot('hall-card');
  await P.enter();
  await until(async function () { return await P.ev('!!window.RichmanAssets'); }, 15000);
  await P.do('press("setup")'); await P.do('press("pref-players",4)'); await P.do('press("solo")');
  await until(async function () { var i = await P.i(); return i.phase === 'playing' && i.tiles === 32; }, 15000);
  /* 擺滿載局面：多家有地有房、神明附身、路障查封、卡片齊（真流程已在其他情境跑） */
  await P.ev('(function(){var N=RichmanNet.state,g=N.g;clearTimeout(N.stepTimer);Richman.debug().anim=null;Richman.debug().animTimers.forEach(clearTimeout);Richman.debug().toast=null;' +
    'g.turn=N.me;g.phase="roll";g.pending=null;g.round=8;g.ply=31;' +
    'var cash=[8600,12400,3900,15200],pos=[7,19,25,29];' +
    'g.players.forEach(function(p,i){p.cash=cash[i];p.pos=pos[i];p.jail=0;p.hospital=0;p.bankrupt=false;p.assets=4200+i*1800});' +
    'g.players[N.me].cards=["dice","roadblock","steal","sendgod","trap"];' +
    'g.players[N.me].god={type:"wealth",left:4};g.players[(N.me+1)%4].god={type:"poor",left:2};' +
    'var lands=g.tiles.map(function(t,i){return t.type==="land"?i:-1}).filter(function(i){return i>=0});' +
    'lands.forEach(function(idx,k){var t=g.tiles[idx];if(k%5===4){t.owner=-1;t.level=0}else{t.owner=k%4;t.level=k%4}});' +
    'var sealed=lands[6];g.tiles[sealed].sealed=2;' +
    'g.roadblocks=[{pos:lands[10],by:(N.me+2)%4}];' +
    'g.godsOnMap=[{type:"land",pos:lands[14]},{type:"fortune",pos:lands[3]}];' +
    'N.v=RichmanEngine.view(g,N.me);N.onChange()})()');
  await sleep(700); await P.shot('main-loaded');
  var fit = await P.do('fit()');
  ok(fit && !fit.out.length && fit.tiles === 32 && fit.pawns === 4 && fit.imgOk, tag + '主畫面滿載版面不超出', fit);
  /* 買地確認卡 */
  await P.ev('(function(){var N=RichmanNet.state,g=N.g;var idx=g.tiles.findIndex(function(t){return t.type==="land"&&t.owner<0});' +
    'g.players[N.me].pos=idx;g.phase="act";g.pending={kind:"buy",tile:idx};N.v=RichmanEngine.view(g,N.me);N.onChange()})()');
  await sleep(500); await P.shot('buy-confirm');
  ok(await P.do('has("buy")') && await P.do('has("decline")'), tag + '買地確認卡顯示');
  /* 用卡片面板 */
  await P.ev('(function(){var N=RichmanNet.state,g=N.g;g.phase="roll";g.pending=null;N.v=RichmanEngine.view(g,N.me);N.onChange()})()');
  await sleep(300);
  ok(await P.do('press("cards")'), tag + '開用卡片面板');
  await sleep(500); await P.shot('cards');
  await P.do('press("sheet-close")');
  /* 神明附身（大字提示＋棋子神明牌） */
  await P.ev('(function(){var N=RichmanNet.state,g=N.g;var seq=g.log.length?g.log[g.log.length-1].seq:0;' +
    'g.log.push({type:"god",seat:N.me,god:"wealth",seq:seq+1});N.v=RichmanEngine.view(g,N.me);N.onChange()})()');
  await sleep(450); await P.shot('god');
  ok(/財神/.test((await P.i()).evcard + (await P.i()).root), tag + '神明附身提示顯示');
  /* 機會＋命運揭曉 */
  await sleep(2400);
  await P.ev('(function(){var N=RichmanNet.state,g=N.g;var seq=g.log.length?g.log[g.log.length-1].seq:0;' +
    'g.log.push({type:"chance",seat:N.me,id:"invoice",seq:seq+1});' +
    'g.log.push({type:"fate",seat:(N.me+1)%4,id:"wallet",seq:seq+2});' +
    'N.v=RichmanEngine.view(g,N.me);N.onChange()})()');
  await sleep(350);
  var toast = (await P.i()).evcard;
  await P.shot('chance-fate');
  ok(/機會/.test(toast), tag + '機會卡先顯示（命運排隊在後）', toast);
  var fateSeen = await until(async function () { var e = (await P.i()).evcard; return /命運/.test(e) ? e : null; }, 9000);
  ok(!!fateSeen, tag + '命運卡接著顯示', fateSeen);
  /* 結算揭曉 */
  await sleep(2400);
  await P.ev('(function(){var N=RichmanNet.state,g=N.g;clearTimeout(N.stepTimer);Richman.debug().anim=null;' +
    'g.phase="over";g.pending=null;' +
    'g.standings=g.players.map(function(p,i){return {seat:i,name:p.name,avatar:p.avatar,cash:p.cash,assets:p.assets,total:p.cash+p.assets,bankrupt:false}})' +
    '.sort(function(a,b){return b.total-a.total});g.standings.forEach(function(r,i){r.rank=i+1});g.winner=g.standings[0].seat;' +
    'N.phase="over";N.v=RichmanEngine.view(g,N.me);N.onChange()})()');
  await sleep(500);
  await P.do('press("reveal-next")'); await sleep(300);
  await P.do('press("reveal-next")'); await sleep(400); await P.shot('settle-reveal');
  ok(/結算揭曉|公佈下一位/.test((await P.i()).root), tag + '結算揭曉顯示', (await P.i()).root.slice(0, 120));
  /* 等待房＋邀請面板 */
  await P.do('press("reveal-all")'); await sleep(300);
  await leaveGame(P); await P.enter();
  await until(function () { return P.do('has("rooms")'); });
  await createRoom(P, 2, 60);
  await sleep(500); await P.shot('room-wait');
  ok(await P.do('press("invite")'), tag + '等待房開邀請面板');
  await sleep(500); await P.shot('waiting-invite');
  await P.do('press("invite-back")');
  /* 觀戰畫面 */
  await P.do('press("net-start")');
  await until(async function () { return (await P.i()).phase === 'playing'; }, 10000);
  var Q = await phone(mk, '觀戰阿嬤', 1);
  ok(await joinRoom(Q, '隆隆'), tag + '觀戰者進房');
  ok(await until(async function () { var i = await Q.i(); return i.joined && i.me === -1; }, 15000), tag + '觀戰 me=-1');
  await sleep(700); await Q.shot('spectate');
  var qfit = await Q.do('fit()');
  ok(qfit && !qfit.out.length, tag + '觀戰版面不超出', qfit);
  await clean([P, Q], tag);
}


/* ---------- 修正驗證：逐格走、走完才跳卡、電腦事件卡、銀行、地圖填滿 ---------- */
async function fixmove(mk) {
  var tag = '修正：', P = await phone(mk, '修正甲', 1); // 真實時間看動畫
  await P.do('press("setup")'); await P.do('press("pref-players",4)'); await P.do('press("pref-bank",1)'); await P.do('press("solo")');
  await until(async function () { var i = await P.i(); return i.phase === 'playing' && i.tiles === 32; }, 15000);
  await until(async function () { return await P.ev('!!window.RichmanAssets'); }, 15000);
  await until(async function () { return !(await P.i()).anim; }, 30000);
  /* 地圖填滿框高、無藍色空格 */
  await sleep(700);
  var cover = await P.ev('(function(){var w=document.querySelector(".rm-mapwrap").getBoundingClientRect();' +
    'var m=document.querySelector(".rm-map").getBoundingClientRect();' +
    'return {wrapH:Math.round(w.height),mapH:Math.round(m.height),topGap:Math.round(m.top-w.top),bottomGap:Math.round(w.bottom-m.bottom)};})()');
  ok(cover.mapH >= cover.wrapH - 10 && cover.topGap <= 6 && cover.bottomGap <= 6, tag + '地圖填滿框高無留白', cover);
  await P.shot('fix-map-cover');
  /* 擺局面：我的前方 6 格是別人旅館；電腦前方 4 格是命運；銀行在我前方 */
  await P.ev('(function(){var N=RichmanNet.state,g=N.g;clearTimeout(N.stepTimer);' +
    'var S=Richman.debug();S.anim=null;S.diceShown=null;S.evCard=null;S.animQueue=[];S.animTimers.forEach(clearTimeout);' +
    'g.players.forEach(function(p){p.cash=15000;p.deposit=0;p.loan=0;p.jail=0;p.hospital=0;p.bankrupt=false;p.god=null;p.cards=[]});' +
    'g.tiles.forEach(function(t){if(t.type==="land"){t.owner=-1;t.level=0;t.sealed=0;t.buildCosts=[]}});' +
    'g.godsOnMap=[];g.roadblocks=[];g.pending=null;g.phase="roll";g.turn=N.me;g.turnIdx=g.order.indexOf(N.me);' +
    'window.__fix={rentTile:23,fateTile:g.tiles.findIndex(function(t){return t.type==="fate"}),' +
    'bankTile:g.tiles.findIndex(function(t){return t.type==="bank"})};' +
    'var rt=g.tiles[23];rt.owner=(N.me+1)%4;rt.level=3;rt.buildCosts=[1000,1000,1000];' +
    'g.players[N.me].pos=17;g.players[N.me].cards=["dice"];' +
    'N.v=RichmanEngine.view(g,N.me);N.onChange()})()');
  await sleep(400);
  /* 真人遙控骰子走 6 格到別人旅館：途中不可跳過路費卡，走完才跳 */
  await P.ev('RichmanNet.act({type:"card",card:"dice",steps:6})');
  await sleep(500);
  var during = await P.i();
  ok(!/過路費/.test(during.evcard), tag + '走的途中不跳過路費卡', during.evcard);
  await P.shot('fix-1-dice-or-moving');
  var samples = [], rentSeen = '';
  for (var k = 0; k < 22; k++) {
    var ec = (await P.i()).evcard; if (/過路費/.test(ec)) rentSeen = ec;
    var pt = await P.ev('(function(){var e=document.getElementById("rm-moving-pawn");if(!e)return null;' +
      'var r=e.getBoundingClientRect();return [Math.round(r.left+r.width/2),Math.round(r.top+r.height/2)];})()');
    if (pt) samples.push(pt);
    if (k === 4) await P.shot('fix-2-moving');
    await sleep(300);
  }
  var distinct = samples.filter(function (pt, i) { return i === 0 || Math.hypot(pt[0] - samples[i - 1][0], pt[1] - samples[i - 1][1]) > 3; });
  ok(distinct.length >= 3, tag + '棋子逐格平滑移動（取樣 ' + samples.length + ' 點、移動 ' + distinct.length + ' 段）', samples);
  var rentCard = rentSeen || (await P.i()).evcard;
  ok(/過路費/.test(rentCard) && /\$/.test(rentCard), tag + '走完才跳過路費卡（付給誰多少）', rentCard);
  await P.shot('fix-3-rent-card');
  await until(async function () { return !(await P.i()).anim; }, 10000);
  /* 電腦踩命運：全桌看得到命運卡 */
  await P.ev('(function(){var N=RichmanNet.state,g=N.g;clearTimeout(N.stepTimer);' +
    'var ai=(N.me+1)%4;g.turn=ai;g.turnIdx=g.order.indexOf(ai);g.phase="roll";g.pending=null;' +
    'g.players[ai].pos=(window.__fix.fateTile-4+g.tiles.length)%g.tiles.length;g.players[ai].cards=["dice"];' +
    'var r=RichmanEngine.apply(g,ai,{type:"card",card:"dice",steps:4});window.__fixFate=r.events.map(function(e){return e.type});' +
    'N.v=RichmanEngine.view(g,N.me);N.onChange()})()');
  await sleep(900);
  ok(!/命運/.test((await P.i()).evcard), tag + '電腦走的途中不跳命運卡', (await P.i()).evcard);
  await P.shot('fix-4-ai-moving');
  await until(async function () { return /命運/.test((await P.i()).evcard); }, 10000);
  ok(/命運/.test((await P.i()).evcard), tag + '電腦踩命運全桌跳命運卡', (await P.i()).evcard);
  await P.shot('fix-5-ai-fate-card');
  await until(async function () { return !(await P.i()).anim; }, 12000);
  /* 經過銀行：暫停跳存領選單，存完繼續走 */
  await P.ev('(function(){var N=RichmanNet.state,g=N.g;clearTimeout(N.stepTimer);' +
    'g.turn=N.me;g.turnIdx=g.order.indexOf(N.me);g.phase="roll";g.pending=null;' +
    'g.players[N.me].pos=(window.__fix.bankTile-2+g.tiles.length)%g.tiles.length;' +
    'g.players[N.me].cash=9000;g.players[N.me].deposit=0;g.players[N.me].cards=["dice"];' +
    'N.v=RichmanEngine.view(g,N.me);N.onChange()})()');
  await sleep(300);
  await P.ev('RichmanNet.act({type:"card",card:"dice",steps:5})');
  await until(async function () { var i = await P.i(); return i.pending === 'bankPass@' + await P.ev('window.__fix.bankTile') && !i.anim; }, 12000);
  var bankUI = await P.ev('document.querySelector(".rm-bank-pending")?document.querySelector(".rm-bank-pending").innerText:""');
  ok(/經過銀行/.test(bankUI) && /存 \$500/.test(bankUI) && /領全部/.test(bankUI), tag + '經過銀行跳存領選單', bankUI.slice(0, 120));
  await P.shot('fix-6-bank-pass');
  await P.ev('document.querySelector("[data-rm=\\"bank-pass\\"][data-op=\\"deposit\\"][data-amt=\\"1000\\"]").click()');
  await until(async function () { return !(await P.i()).anim; }, 12000);
  var afterBank = await P.ev('(function(){var N=RichmanNet.state;return {deposit:N.g.players[N.me].deposit,pos:N.g.players[N.me].pos,bank:window.__fix.bankTile};})()');
  ok(afterBank.deposit === 1000 && afterBank.pos === (afterBank.bank + 3) % 32, tag + '存款後繼續走完剩餘步數', afterBank);
  await P.shot('fix-7-after-bank');
  /* 停銀行貸款卡 */
  await P.ev('(function(){var N=RichmanNet.state,g=N.g;clearTimeout(N.stepTimer);' +
    'g.turn=N.me;g.turnIdx=g.order.indexOf(N.me);g.phase="roll";g.pending=null;' +
    'g.players[N.me].pos=(window.__fix.bankTile-2+g.tiles.length)%g.tiles.length;g.players[N.me].cards=["dice"];g.players[N.me].loan=0;' +
    'N.v=RichmanEngine.view(g,N.me);N.onChange()})()');
  await sleep(300);
  await P.ev('RichmanNet.act({type:"card",card:"dice",steps:2})');
  await until(async function () { var i = await P.i(); return i.pending.indexOf('bankLoan') === 0 && !i.anim; }, 12000);
  ok(await P.do('has("bank-loan")'), tag + '停銀行跳貸款確認卡');
  await P.shot('fix-8-bank-loan');
  await clean([P], tag);
}

/* ---------- 修正驗證：兩指縮放＋拖曳順暢、鏡頭固定/跟隨、選單不被擋 ---------- */
async function pinch(mk) {
  var tag = '縮放：', P = await phone(mk, '縮放甲', 1);
  await P.do('press("setup")'); await P.do('press("pref-players",4)'); await P.do('press("solo")');
  await until(async function () { var i = await P.i(); return i.phase === 'playing' && i.tiles === 32; }, 15000);
  await until(async function () { return await P.ev('!!window.RichmanAssets'); }, 15000);
  await P.ev('(function(){var N=RichmanNet.state,g=N.g;clearTimeout(N.stepTimer);' +
    'var S=Richman.debug();S.anim=null;S.diceShown=null;S.evCard=null;S.animQueue=[];S.animTimers.forEach(clearTimeout);S.toast=null;' +
    'g.turn=N.me;g.phase="roll";g.pending=null;N.v=RichmanEngine.view(g,N.me);N.onChange();' +
    'window.__pinch={fire:function(type,id,x,y){var w=document.getElementById("rm-mapwrap");' +
    'w.dispatchEvent(new PointerEvent(type,{pointerId:id,clientX:x,clientY:y,bubbles:true,cancelable:true,pointerType:"touch",isPrimary:id===1}));},' +
    'state:function(){var w=document.getElementById("rm-mapwrap"),r=w.getBoundingClientRect(),m=Richman.debug().map;' +
    'return {scale:m.scale,tx:m.tx,ty:m.ty,left:r.left,top:r.top,width:r.width,height:r.height,' +
    'btns:[].slice.call(document.querySelectorAll(".rm-mapctl button")).map(function(b){return b.textContent})};}}})()');
  await sleep(500);
  var s0 = await P.ev('__pinch.state()');
  ok(s0.btns.join('/') === '固定鏡頭/跟隨目標', tag + '地圖按鈕是固定鏡頭＋跟隨目標（無＋／−）', s0.btns);
  await P.shot('pinch-0-start');
  /* 雙指張開＋中點右上移動，10 步取樣：倍率單調、每步無跳變、中點錨點不漂移 */
  var cx = s0.left + s0.width / 2, cy = s0.top + s0.height / 2, samples = [s0];
  await P.ev('__pinch.fire("pointerdown",1,' + (cx - 40) + ',' + cy + ');__pinch.fire("pointerdown",2,' + (cx + 40) + ',' + cy + ')');
  for (var k = 1; k <= 10; k++) {
    var half = 40 + k * 6, mx = cx + k * 3, my = cy - k * 2;
    await P.ev('__pinch.fire("pointermove",1,' + (mx - half) + ',' + my + ');__pinch.fire("pointermove",2,' + (mx + half) + ',' + my + ')');
    samples.push(await P.ev('__pinch.state()'));
    if (k === 5) await P.shot('pinch-1-mid');
    await sleep(50);
  }
  var mono = samples.every(function (s, i) { return i === 0 || s.scale >= samples[i - 1].scale - 1e-9; });
  var maxStep = Math.max.apply(null, samples.slice(1).map(function (s, i) {
    return Math.max(Math.abs(s.scale - samples[i].scale) / samples[i].scale, Math.abs(s.tx - samples[i].tx) / 140, Math.abs(s.ty - samples[i].ty) / 140); })); /* 滿屏起始倍率1、地圖變高，步差看相對值 */
  var s1 = samples[samples.length - 1];
  ok(mono && s1.scale > s0.scale * 1.8, tag + '雙指張開放大（' + s0.scale.toFixed(2) + '→' + s1.scale.toFixed(2) + '）', samples.map(function (s) { return +s.scale.toFixed(2); }));
  ok(maxStep < 0.45, tag + '縮放每步連續無跳變（最大步差 ' + maxStep.toFixed(3) + '）');
  await P.shot('pinch-2-zoomed');
  /* 放開一指，剩下一指續拖到另一角：第一步不可跳位 */
  var remainX = cx + 30 - 100, remainY = cy - 20;
  await P.ev('__pinch.fire("pointerup",2,' + (cx + 30 + 100) + ',' + remainY + ')');
  var beforeDrag = await P.ev('__pinch.state()');
  await P.ev('__pinch.fire("pointermove",1,' + (remainX - 8) + ',' + (remainY + 5) + ')');
  var firstStep = await P.ev('__pinch.state()');
  ok(Math.abs(firstStep.tx - beforeDrag.tx) < 16 && Math.abs(firstStep.ty - beforeDrag.ty) < 16,
    tag + '放開一指續拖不跳位', { before: [beforeDrag.tx, beforeDrag.ty], after: [firstStep.tx, firstStep.ty] });
  for (var j = 2; j <= 8; j++) {
    await P.ev('__pinch.fire("pointermove",1,' + (remainX - j * 14) + ',' + (remainY + j * 8) + ')');
    await sleep(50);
  }
  var s2 = await P.ev('__pinch.state()');
  ok(s2.tx < firstStep.tx - 40 && s2.scale === s1.scale, tag + '放大後拖曳到另一角、倍率不變', { tx: [firstStep.tx, s2.tx], scale: s2.scale });
  await P.shot('pinch-3-dragged-corner');
  await P.ev('__pinch.fire("pointerup",1,' + (remainX - 112) + ',' + (remainY + 64) + ')');
  await sleep(600);
  var s3 = await P.ev('__pinch.state()');
  ok(Math.abs(s3.scale - s2.scale) < 1e-9 && Math.abs(s3.tx - s2.tx) < 1 && Math.abs(s3.ty - s2.ty) < 1,
    tag + '放開不回彈亂跳', { before: [s2.scale, s2.tx, s2.ty], after: [s3.scale, s3.tx, s3.ty] });
  /* 縮到上限後反向合指：第一步就要立刻縮小（舊版基準式有死區黏滯） */
  await P.ev('__pinch.fire("pointerdown",1,' + (cx - 30) + ',' + cy + ');__pinch.fire("pointerdown",2,' + (cx + 30) + ',' + cy + ')');
  for (var m = 1; m <= 8; m++) {
    var hh = 30 + m * 22;
    await P.ev('__pinch.fire("pointermove",1,' + (cx - hh) + ',' + cy + ');__pinch.fire("pointermove",2,' + (cx + hh) + ',' + cy + ')');
    await sleep(40);
  }
  var sMax = await P.ev('__pinch.state()');
  ok(sMax.scale >= 3.19, tag + '雙指放大到上限 3.2（' + sMax.scale.toFixed(2) + '）', sMax.scale);
  await P.ev('__pinch.fire("pointermove",1,' + (cx - 190) + ',' + cy + ');__pinch.fire("pointermove",2,' + (cx + 190) + ',' + cy + ')');
  var sRev = await P.ev('__pinch.state()');
  ok(sRev.scale < sMax.scale - 0.05, tag + '上限反向合指立刻縮小無死區（' + sMax.scale.toFixed(2) + '→' + sRev.scale.toFixed(2) + '）', sRev.scale);
  await P.ev('__pinch.fire("pointerup",1,' + (cx - 190) + ',' + cy + ');__pinch.fire("pointerup",2,' + (cx + 190) + ',' + cy + ')');
  await sleep(300);
  /* 放大後單指拖到四角：左上/右下都看得到、放開不回彈 */
  var dragTo = async function (dx, dy) {
    var st = await P.ev('__pinch.state()'), px = st.left + st.width / 2, py = st.top + st.height / 2;
    await P.ev('__pinch.fire("pointerdown",1,' + px + ',' + py + ')');
    for (var q = 1; q <= 6; q++) {
      await P.ev('__pinch.fire("pointermove",1,' + (px + dx * q / 6) + ',' + (py + dy * q / 6) + ')');
      await sleep(40);
    }
    await P.ev('__pinch.fire("pointerup",1,' + (px + dx) + ',' + (py + dy) + ')');
    await sleep(250);
    return P.ev('__pinch.state()');
  };
  var cornerTL = await dragTo(900, 900);
  ok(cornerTL.tx > 0 && cornerTL.ty > 0, tag + '放大拖到左上角看得到（tx ' + Math.round(cornerTL.tx) + ' ty ' + Math.round(cornerTL.ty) + '）', cornerTL);
  await P.shot('pinch-5-corner-tl');
  var cornerBR = await dragTo(-1800, -1800);
  ok(cornerBR.tx < cornerBR.width - cornerBR.width * cornerBR.scale && cornerBR.ty < cornerBR.height - cornerBR.width * cornerBR.scale,
    tag + '放大拖到右下角看得到（tx ' + Math.round(cornerBR.tx) + ' ty ' + Math.round(cornerBR.ty) + '）', cornerBR);
  await P.shot('pinch-6-corner-br');
  /* 中倍率（scale=1，地圖寬=框寬）橫向也要拖得動，不強制置中卡住 */
  await P.ev('(function(){var m=Richman.debug().map;m.scale=1;m.tx=0;m.ty=0;})()');
  var midPan = await dragTo(-90, 0);
  ok(midPan.tx < -35, tag + '中倍率橫向拖曳不卡（tx ' + Math.round(midPan.tx) + '）', midPan);
  /* 手勢中觸發重繪（事件卡/狀態更新）：地圖元素不被換掉、手勢不斷 */
  await P.ev('(function(){var m=Richman.debug().map;m.tx=0;m.ty=0;})()');
  var gst = await P.ev('__pinch.state()');
  var gpx = gst.left + gst.width / 2, gpy = gst.top + gst.height / 2;
  await P.ev('__pinch.fire("pointerdown",1,' + gpx + ',' + gpy + ')');
  await P.ev('__pinch.fire("pointermove",1,' + (gpx - 30) + ',' + gpy + ')');
  var sameEl = await P.ev('(function(){window.__mapEl=document.getElementById("rm-map");RichmanNet.state.onChange();' +
    'return document.getElementById("rm-map")===window.__mapEl;})()');
  ok(sameEl, tag + '手勢中重繪不換地圖元素（pointer capture 不斷）');
  var gBefore = await P.ev('__pinch.state()');
  await P.ev('__pinch.fire("pointermove",1,' + (gpx - 70) + ',' + gpy + ')');
  var gAfter = await P.ev('__pinch.state()');
  ok(gAfter.tx < gBefore.tx - 25, tag + '重繪後手勢繼續跟手拖曳', { before: gBefore.tx, after: gAfter.tx });
  await P.ev('__pinch.fire("pointerup",1,' + (gpx - 70) + ',' + gpy + ')');
  await sleep(700); // 等 suppressClick 過期再按選單
  /* 選單：每一顆按鈕中心點最上層都是按鈕自己（不被地圖控制鈕擋），離開可點 */
  await P.do('press("menu")'); await sleep(400);
  var menuCheck = await P.ev('(function(){var panel=document.getElementById("rm-panel");' +
    'var btns=[].slice.call(panel.querySelectorAll("button")).filter(function(b){return b.offsetParent!==null});' +
    'var bad=[];btns.forEach(function(b){b.scrollIntoView({block:"center"});var r=b.getBoundingClientRect();' +
    'var t=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);' +
    'if(!t||!(t===b||b.contains(t)))bad.push(b.textContent.trim().slice(0,14)+"←"+(t?(t.className||t.tagName):"none"));});' +
    'var leave=btns.filter(function(b){return b.dataset.rm==="hall"})[0];' +
    'if(leave)leave.scrollIntoView({block:"center"});' +
    'return {count:btns.length,bad:bad,leave:leave?leave.textContent.trim():"",panelZ:getComputedStyle(panel).zIndex};})()');
  ok(menuCheck.count > 5 && !menuCheck.bad.length, tag + '選單每一項都不被擋（' + menuCheck.count + ' 顆，panel z=' + menuCheck.panelZ + '）', menuCheck);
  await P.shot('pinch-4-menu');
  ok(/離開/.test(menuCheck.leave) && await P.do('press("hall")'), tag + '選單離開大廳可點（' + menuCheck.leave + '）');
  ok(await until(async function () { return (await P.i()).screen === 'hall'; }, 8000), tag + '按離開回到大廳');
  await clean([P], tag);
}

/* ---------- 點格資訊：輕點跳地主/等級/過路費，拖曳不誤觸 ---------- */
async function tileinfo(mk) {
  var tag = '點格：', P = await phone(mk, '點格甲', 1);
  await P.do('press("setup")'); await P.do('press("pref-players",4)'); await P.do('press("solo")');
  await until(async function () { var i = await P.i(); return i.phase === 'playing' && i.tiles === 32; }, 15000);
  await until(async function () { return await P.ev('!!window.RichmanAssets'); }, 15000);
  var setup = await P.ev('(function(){var N=RichmanNet.state,g=N.g;clearTimeout(N.stepTimer);' +
    'var S=Richman.debug();S.anim=null;S.diceShown=null;S.evCard=null;S.animQueue=[];S.animTimers.forEach(clearTimeout);S.toast=null;S.sheet="";' +
    'g.turn=N.me;g.phase="roll";g.pending=null;' +
    'var lands=g.tiles.map(function(t,i){return t.type==="land"?i:-1}).filter(function(i){return i>=0});' +
    'lands.forEach(function(idx,k){var t=g.tiles[idx];t.owner=k%4;t.level=k%5===4?0:(k%4)+1;t.sealed=0});' +
    'N.v=RichmanEngine.view(g,N.me);N.onChange();' +
    'window.__tap={fire:function(type,id,x,y){var w=document.getElementById("rm-mapwrap");' +
    'w.dispatchEvent(new PointerEvent(type,{pointerId:id,clientX:x,clientY:y,bubbles:true,cancelable:true,pointerType:"touch",isPrimary:true}));},' +
    'tileXY:function(i){var el=document.querySelector("[data-info=\\""+i+"\\"]");var r=el.getBoundingClientRect();' +
    'return {x:r.left+r.width/2,y:r.top+r.height/2};},' +
    'sheet:function(){var s=document.querySelector(".rm-sheet");return s?s.innerText.replace(/\\s+/g," "):"";}};' +
    'var pick=lands.filter(function(i){return g.tiles[i].level===3&&g.tiles[i].owner!==N.me})[0];' +
    'return {pick:pick,name:g.tiles[pick].name,owner:g.players[g.tiles[pick].owner].name};})()');
  await sleep(600);
  await P.shot('tileinfo-0-loaded');
  var xy = await P.ev('__tap.tileXY(' + setup.pick + ')');
  await P.ev('__tap.fire("pointerdown",1,' + xy.x + ',' + xy.y + ')');
  await sleep(80);
  await P.ev('__tap.fire("pointerup",1,' + xy.x + ',' + xy.y + ')');
  await sleep(400);
  var sheet = await P.ev('__tap.sheet()');
  ok(sheet.indexOf(setup.name) >= 0 && sheet.indexOf('地主：' + setup.owner) >= 0 &&
     /第 3 級・大樓/.test(sheet) && /走過去過路費：\$/.test(sheet),
     tag + '輕點格子跳資訊（地主/等級/過路費）', sheet);
  await P.shot('tileinfo-1-card');
  /* 拖曳經過格子不誤觸：收起後從格子上拖走，資訊不應再跳 */
  await P.do('press("sheet-close")'); await sleep(300);
  var xy2 = await P.ev('__tap.tileXY(' + setup.pick + ')');
  await P.ev('__tap.fire("pointerdown",1,' + xy2.x + ',' + xy2.y + ')');
  for (var k = 1; k <= 5; k++) {
    await P.ev('__tap.fire("pointermove",1,' + (xy2.x - k * 16) + ',' + (xy2.y + k * 6) + ')');
    await sleep(40);
  }
  await P.ev('__tap.fire("pointerup",1,' + (xy2.x - 80) + ',' + (xy2.y + 30) + ')');
  await sleep(400);
  ok((await P.ev('__tap.sheet()')) === '', tag + '拖曳地圖不誤觸點格資訊');
  await clean([P], tag);
}

/* ---------- 陷害卡：警車右邊開進抓人、往左開走、目標關進監獄格（單人電腦＋雙人連線同步） ---------- */
async function trap(mk) {
  var tag = '陷害：', P = await phone(mk, '陷害甲', 1); // 真實時間看警車動畫
  await P.do('press("setup")'); await P.do('press("pref-players",4)'); await P.do('press("solo")');
  await until(async function () { var i = await P.i(); return i.phase === 'playing' && i.tiles === 32; }, 15000);
  await until(async function () { return await P.ev('!!window.RichmanAssets'); }, 15000);
  await until(async function () { return !(await P.i()).anim; }, 30000);
  var setup = await P.ev('(function(){var N=RichmanNet.state,g=N.g;clearTimeout(N.stepTimer);' +
    'var S=Richman.debug();S.anim=null;S.police=null;S.diceShown=null;S.evCard=null;S.animQueue=[];S.animTimers.forEach(clearTimeout);S.toast=null;S.sheet="";' +
    'g.players.forEach(function(p){p.cash=15000;p.jail=0;p.hospital=0;p.bankrupt=false;p.god=null;p.cards=[]});' +
    'g.godsOnMap=[];g.roadblocks=[];g.pending=null;g.phase="roll";g.turn=N.me;g.turnIdx=g.order.indexOf(N.me);' +
    'var police=g.tiles.findIndex(function(t){return t.type==="police"});' +
    'var target=(N.me+1)%4;g.players[N.me].pos=3;g.players[N.me].cards=["trap"];g.players[target].pos=30;' +
    'window.__trap={target:target,police:police,from:30};' +
    'N.v=RichmanEngine.view(g,N.me);N.onChange();return window.__trap;})()');
  await sleep(500);
  await P.shot('trap-0-before');
  /* 頁面內記錄器：50ms 取樣警車階段/位置/抓人/事件卡（截圖慢，靠記錄器證明順序） */
  await P.ev('window.__trapRec=[];window.__trapTimer=setInterval(function(){var S=Richman.debug();' +
    'var car=document.getElementById("rm-police-car");var r=car?car.getBoundingClientRect():null;' +
    'var ec=document.querySelector(".rm-evcard");' +
    'window.__trapRec.push({phase:S.police?S.police.phase:"",carX:r?Math.round(r.left+r.width/2):null,' +
    'captured:!!document.querySelector(".rm-pawn-captured"),evcard:ec?ec.textContent:""});},50)');
  await P.ev('RichmanNet.act({type:"card",card:"trap",target:window.__trap.target})');
  await sleep(800); await P.shot('trap-1-car-enter');
  await sleep(450); await P.shot('trap-2-grab');
  await sleep(600); await P.shot('trap-3-car-leave');
  await sleep(900); await P.shot('trap-4-jail-card');
  await until(async function () { return !(await P.i()).anim; }, 10000);
  var rec = await P.ev('clearInterval(window.__trapTimer);window.__trapRec');
  var phases = rec.map(function (r) { return r.phase; }).filter(Boolean);
  var seq = phases.filter(function (x, i) { return i === 0 || x !== phases[i - 1]; }).join('>');
  ok(seq.indexOf('enter') >= 0 && seq.indexOf('enter') < seq.indexOf('grab') && seq.indexOf('grab') < seq.indexOf('leave'),
    tag + '警車順序：右邊開進→停下抓人→往左開走（' + seq + '）', seq);
  ok(rec.some(function (r) { return r.captured; }), tag + '目標被抓進警車（棋子縮進車）');
  var carXs = rec.filter(function (r) { return r.carX !== null; }).map(function (r) { return r.carX; });
  ok(carXs.length > 5 && Math.max.apply(null, carXs) - Math.min.apply(null, carXs) > 120,
    tag + '警車橫越畫面（x ' + Math.max.apply(null, carXs) + '→' + Math.min.apply(null, carXs) + '）', carXs);
  var cardRec = rec.filter(function (r) { return /陷害卡/.test(r.evcard) && /監獄/.test(r.evcard); })[0];
  ok(!!cardRec, tag + '動畫後跳陷害監獄卡', cardRec && cardRec.evcard);
  var fin = await P.i();
  ok(fin.pos[setup.target] === setup.police && fin.jail[setup.target] === 2,
    tag + '目標離開原地、關在監獄格 2 回合', { pos: fin.pos, jail: fin.jail, police: setup.police });
  var pawnAtJail = await P.ev('(function(){var t=document.querySelector("[data-info=\""+window.__trap.police+"\"]");' +
    'return !!(t&&t.querySelector(".rm-pawn[data-seat=\""+window.__trap.target+"\"]"));})()');
  ok(pawnAtJail, tag + '目標棋子出現在監獄格上');
  await P.shot('trap-5-at-jail');
  await clean([P], tag);

  /* 雙人連線：房主陷害客人，兩邊都看得到警車與結果 */
  var A = await phone(mk, '陷害房主', 1), B = await phone(mk, '陷害客人', 1);
  await createRoom(A, 2, 0);
  ok(await joinRoom(B, '陷害房主'), tag + '客人加入房間');
  await until(async function () { return (await infos([A, B])).every(function (x) { return x.joined && x.seats.length === 2; }); });
  await A.do('press("net-start")');
  await until(async function () { return (await infos([A, B])).every(function (x) { return x.phase === 'playing' && x.tiles === 16; }); }, 15000);
  await until(async function () { return (await infos([A, B])).every(function (x) { return !x.anim; }); }, 30000);
  var duoSetup = await A.ev('(function(){var N=RichmanNet.state,g=N.g;clearTimeout(N.stepTimer);' +
    'var S=Richman.debug();S.anim=null;S.police=null;S.diceShown=null;S.evCard=null;S.animQueue=[];S.animTimers.forEach(clearTimeout);S.toast=null;' +
    'g.players.forEach(function(p){p.cash=15000;p.jail=0;p.hospital=0;p.bankrupt=false;p.god=null;p.cards=[]});' +
    'g.godsOnMap=[];g.roadblocks=[];g.pending=null;g.phase="roll";g.turn=N.me;g.turnIdx=g.order.indexOf(N.me);' +
    'var police=g.tiles.findIndex(function(t){return t.type==="police"});var target=1-N.me;' +
    'g.players[N.me].pos=2;g.players[N.me].cards=["trap"];g.players[target].pos=18;' +
    'window.__trap={target:target,police:police};N.v=RichmanEngine.view(g,N.me);N.onChange();return window.__trap;})()');
  await sleep(600);
  await A.ev('RichmanNet.act({type:"card",card:"trap",target:window.__trap.target})');
  var seenA = await until(async function () { var i = await A.i(); return i.car ? i : null; }, 8000);
  var seenB = await until(async function () { var i = await B.i(); return i.car ? i : null; }, 8000);
  ok(!!seenA && !!seenB, tag + '連線兩邊都看得到警車', { A: seenA && seenA.police, B: seenB && seenB.police });
  await B.shot('trap-6-guest-sees-car');
  var cardB = await until(async function () { var e = (await B.i()).evcard; return /陷害卡/.test(e) && /監獄/.test(e) ? e : null; }, 12000);
  ok(!!cardB, tag + '客人端跳陷害監獄卡', cardB);
  await until(async function () { return (await infos([A, B])).every(function (x) { return !x.anim; }); }, 15000);
  var finAB = await infos([A, B]);
  ok(finAB.every(function (x) { return x.pos[duoSetup.target] === duoSetup.police && x.jail[duoSetup.target] === 2; }),
    tag + '連線同步：兩邊目標都在監獄格關 2 回合', finAB.map(function (x) { return { pos: x.pos, jail: x.jail }; }));
  await A.shot('trap-7-duo-at-jail');
  await clean([A, B], tag);
  await leaveGame(B); await leaveGame(A);
}


/* ---------- 路障擋自己＋經過神明不附身 ---------- */
async function rbgod(mk) {
  var tag = '路障神明：', P = await phone(mk, '路障甲', 1);
  ok(await P.do('press("setup")'), tag + '進設定', await P.i());
  await P.do('press("pref-players",2)');
  ok(await P.do('press("solo")'), tag + '開始單人', await P.i());
  ok(await until(async function () { var i = await P.i(); return i.phase === 'playing' && i.tiles === 16; }, 15000), tag + '開局 16 格', await P.i());
  await until(async function () { return await P.ev('!!window.RichmanAssets'); }, 15000);
  await until(async function () { return !(await P.i()).anim; }, 30000);
  var reset = function (extra) { return P.ev('(function(){var N=RichmanNet.state,g=N.g;clearTimeout(N.stepTimer);' +
    'var S=Richman.debug();S.anim=null;S.police=null;S.diceShown=null;S.evCard=null;S.animQueue=[];S.animTimers.forEach(clearTimeout);S.toast=null;S.sheet="";' +
    'g.players.forEach(function(p){p.cash=30000;p.jail=0;p.hospital=0;p.bankrupt=false;p.god=null;p.cards=[];p.pos=0});' +
    'g.godsOnMap=[];g.roadblocks=[];g.pending=null;g.phase="roll";g.turn=N.me;g.turnIdx=g.order.indexOf(N.me);' +
    'g.players[N.me].pos=2;g.players[N.me].cards=["dice"];' + extra +
    'N.v=RichmanEngine.view(g,N.me);N.onChange();return N.me;})()'); };
  var me = await reset('g.roadblocks=[{pos:5,owner:N.me}];');
  await sleep(500); await P.shot('rbgod-0-own-roadblock');
  await P.ev('window.__rbRec=[];window.__rbTimer=setInterval(function(){var ec=document.querySelector(".rm-evcard");' +
    'if(ec)window.__rbRec.push(ec.textContent);},50)');
  await P.ev('RichmanNet.act({type:"card",card:"dice",steps:6})');
  var card = await until(async function () { var e = (await P.i()).evcard; return /路障/.test(e) ? e : null; }, 12000);
  ok(!!card && /自己放的路障/.test(card), tag + '自己路障擋下跳事件卡', card);
  await P.shot('rbgod-1-blocked-card');
  await until(async function () { return !(await P.i()).anim; }, 12000);
  var fin = await P.i();
  ok(fin.pos[me] === 5, tag + '被自己路障擋在第 5 格（剩餘步數取消）', fin.pos);
  var rbLeft = await P.ev('RichmanNet.state.v.roadblocks.length');
  ok(rbLeft === 0, tag + '路障被消耗移除', rbLeft);
  /* 經過神明不附身 */
  await reset('g.godsOnMap=[{type:"wealth",pos:5}];');
  await sleep(500);
  await P.ev('RichmanNet.act({type:"card",card:"dice",steps:6})');
  await until(async function () { return !(await P.i()).anim; }, 15000);
  var fin2 = await P.i();
  var godLeft = await P.ev('RichmanNet.state.v.godsOnMap.length');
  ok(fin2.pos[me] === 8 && !fin2.gods[me] && godLeft === 1, tag + '經過財神格不附身、神明留在地圖', { pos: fin2.pos, gods: fin2.gods, godLeft: godLeft });
  await P.shot('rbgod-2-pass-god');
  await clean([P], tag);
}

/* ---------- 初始資金：預設依人數/自訂保留/清空回預設/房主同步客人＋集區標示 ---------- */
async function cash(mk) {
  var tag = '初始資金：', P = await phone(mk, '資金甲', 20);
  var cashVal = function () { return P.ev('(function(){var i=document.querySelector("[data-rm-cash]");return i?i.value:null})()'); };
  var setCash = function (v) { return P.ev('(function(){var i=document.querySelector("[data-rm-cash]");if(!i)return false;i.value=' + JSON.stringify(v) + ';i.dispatchEvent(new Event("change",{bubbles:true}));return true})()'); };
  await P.do('press("setup")');
  await P.do('press("pref-players",2)');
  ok(await cashVal() === '15000', tag + '2 人預設 $15,000', await cashVal());
  await P.shot('cash-setup-2p');
  await P.do('press("pref-players",3)');
  ok(await cashVal() === '30000', tag + '切 3 人預設跟著變 $30,000', await cashVal());
  await P.do('press("pref-players",4)');
  ok(await cashVal() === '45000', tag + '切 4 人預設 $45,000', await cashVal());
  await setCash('45000'); await sleep(200);
  ok(await cashVal() === '45000', tag + '手動改 $45,000', await cashVal());
  await P.do('press("pref-players",2)');
  ok(await cashVal() === '15000', tag + '切2人不帶入4人手動值（分開記）', await cashVal());
  await P.do('press("pref-players",4)');
  ok(await cashVal() === '45000', tag + '切回4人帶入上次 $45,000', await cashVal());
  await P.do('press("pref-players",2)');
  await setCash(''); await sleep(200);
  ok(await cashVal() === '15000', tag + '清空回 2 人預設 $15,000', await cashVal());
  await setCash('999999'); await sleep(200);
  ok(await cashVal() === '200000', tag + '超過上限夾到 $200,000', await cashVal());
  await setCash('50000'); await sleep(200);
  await P.do('press("solo")');
  ok(await until(async function () { var i = await P.i(); return i.phase === 'playing' && i.cash.length === 2 && i.cash.every(function (c) { return c === 50000; }); }, 15000),
     tag + '單人自訂 $50,000 開局每人現金正確', await P.i());
  await P.shot('cash-game-start');
  /* 集區標示：區色小條數＝土地數、圖例、資產依區分組、點格進度文字 */
  var dist = await P.ev('(function(){var N=RichmanNet.state,g=N.g;clearTimeout(N.stepTimer);' +
    'var S=Richman.debug();S.anim=null;S.evCard=null;S.animQueue=[];S.toast=null;' +
    'g.tiles.forEach(function(t){if(t.type==="land"&&t.district===0){t.owner=N.me;t.level=1}});' +
    'var other=g.tiles.filter(function(t){return t.type==="land"&&t.district===1});other[0].owner=N.me;' +
    'N.v=RichmanEngine.view(g,N.me);N.onChange();' +
    'return {bars:document.querySelectorAll(".rm-district-bar").length,' +
    'lands:g.tiles.filter(function(t){return t.type==="land"}).length,' +
    'legend:(document.querySelector(".rm-district-legend")||{}).textContent||""};})()');
  await sleep(400);
  ok(dist.bars === dist.lands, tag + '區色小條每塊地一條（圖例改放說明）', dist);
  await P.shot('district-map');
  await P.do('press("assets")'); await sleep(400);
  var sheet = await P.ev('(function(){var s=document.querySelector(".rm-sheet");return s?s.innerText.replace(/\\s+/g," "):""})()');
  ok(/區 \d+\/\d+/.test(sheet) && /集滿，過路費×2/.test(sheet), tag + '資產清單依區分組＋進度＋集滿標示', sheet.slice(0, 300));
  await P.shot('district-assets');
  await clean([P], tag);
  await leaveGame(P);
  /* 連線：房主改初始資金，客人等待房與開局都照房主設定，房間列表也顯示 */
  var A = await phone(mk, '房主甲', 20), B = await phone(mk, '客人乙', 20);
  await createRoom(A, 2, 0);
  await A.ev('(function(){var i=document.querySelector("[data-rm-cash=\\"room\\"]");i.value="42000";i.dispatchEvent(new Event("change",{bubbles:true}))})()');
  await sleep(300);
  ok(await A.ev('RichmanNet.state.startCash') === 42000, tag + '房主等待房改初始資金 $42,000');
  await A.shot('cash-room-host');
  await B.do('press("rooms")'); await sleep(600);
  var listText = await B.ev('(function(){var p=document.getElementById("rm-panel");return p?p.innerText.replace(/\\s+/g," "):""})()');
  ok(/初始資金 \$42,000/.test(listText), tag + '房間列表顯示初始資金', listText.slice(0, 300));
  await B.shot('cash-room-list');
  ok(await joinRoom(B, '房主甲'), tag + '客人加入房間');
  ok(await until(async function () { return await B.ev('RichmanNet.state.joined && RichmanNet.state.startCash===42000'); }, 15000),
     tag + '客人等待房收到房主初始資金');
  var waitText = await B.ev('(function(){var p=document.getElementById("rm-panel");return p?p.innerText.replace(/\\s+/g," "):""})()');
  ok(/初始資金 \$42,000/.test(waitText), tag + '客人等待房畫面顯示初始資金', waitText.slice(0, 300));
  await A.do('press("net-start")');
  ok(await until(async function () {
    var is = await infos([A, B]);
    return is.every(function (x) { return x.phase === 'playing' && x.cash.length === 2 && x.cash.every(function (c) { return c === 42000; }); });
  }, 15000), tag + '連線開局兩邊每人 $42,000');
  await clean([A, B], tag);
  await leaveGame(B); await leaveGame(A);
}

/* ---------- 買地＋蓋一級確認卡 ---------- */
async function buybuild(mk) {
  var tag = '買地蓋房：', P = await phone(mk, '買地甲', 1);
  await P.do('press("setup")'); await P.do('press("pref-players",2)'); await P.do('press("solo")');
  await until(async function () { var i = await P.i(); return i.phase === 'playing' && i.tiles === 16; }, 15000);
  await until(async function () { return await P.ev('!!window.RichmanAssets'); }, 15000);
  await until(async function () { return !(await P.i()).anim; }, 30000);
  var setup = await P.ev('(function(){var N=RichmanNet.state,g=N.g;clearTimeout(N.stepTimer);' +
    'var S=Richman.debug();S.anim=null;S.diceShown=null;S.evCard=null;S.animQueue=[];S.animTimers.forEach(clearTimeout);S.toast=null;S.sheet="";' +
    'g.players.forEach(function(p){p.cash=30000;p.jail=0;p.hospital=0;p.bankrupt=false;p.god=null;p.cards=[]});' +
    'g.godsOnMap=[];g.roadblocks=[];g.pending=null;g.phase="roll";g.turn=N.me;g.turnIdx=g.order.indexOf(N.me);' +
    'var li=g.tiles.findIndex(function(t){return t.type==="land"&&t.price>=1500});' +
    'g.players[N.me].pos=(li-2+g.tiles.length)%g.tiles.length;g.players[N.me].cards=["dice"];' +
    'window.__bb={li:li,name:g.tiles[li].name,price:g.tiles[li].price};' +
    'N.v=RichmanEngine.view(g,N.me);N.onChange();return window.__bb;})()');
  await P.ev('RichmanNet.act({type:"card",card:"dice",steps:2})');
  await until(async function () { return await P.ev('!!document.querySelector("[data-rm=\\"buy-build\\"]")'); }, 15000);
  await sleep(600);
  var card = await P.ev('(function(){var b=document.querySelector("[data-rm=\\"buy-build\\"]");var p=document.querySelector(".rm-pending");' +
    'return {btn:b?b.textContent.trim():"",disabled:b?b.disabled:true,text:p?p.innerText.replace(/\\s+/g," "):""};})()');
  ok(/買地＋蓋一級 \$/.test(card.btn) && !card.disabled, tag + '確認卡有買地＋蓋一級總價按鈕（' + card.btn + '）', card);
  ok(/只買地/.test(card.text) && /不買/.test(card.text), tag + '只買地/不買也在', card);
  await P.shot('buybuild-1-card');
  var before = await P.ev('RichmanNet.state.g.players[RichmanNet.state.me].cash');
  await P.do('press("buy-build")');
  await sleep(800);
  var after = await P.ev('(function(){var N=RichmanNet.state,g=N.g,t=g.tiles[window.__bb.li];' +
    'return {owner:t.owner,me:N.me,level:t.level,cash:g.players[N.me].cash,price:t.price};})()');
  ok(after.owner === after.me && after.level === 1 && after.cash < before - after.price,
     tag + '按下後買地＋一級建築、扣總價', after);
  await P.shot('buybuild-2-built');
  await clean([P], tag);
}

/* ---------- 地圖選目標＋手牌5張＋骰子顆數＋監獄無保釋 ---------- */
async function pickdice(mk) {
  var tag = '選目標骰子：', P = await phone(mk, '選目標甲', 1);
  await until(async function () { return await P.ev('!!window.RichmanAssets'); }, 15000);
  await P.do('press("setup")'); await P.do('press("pref-players",2)');
  var dicePressed = await P.ev('(function(){var b=document.querySelector("[data-rm=\\"pref-dice\\"][aria-pressed=\\"true\\"]");return b?b.dataset.v:null})()');
  ok(dicePressed === '1', tag + '單人設定 2 人預設 1 顆骰子', dicePressed);
  await P.shot('pickdice-1-setup-dice');
  await P.do('press("solo")');
  await until(async function () { var i = await P.i(); return i.phase === 'playing' && i.tiles === 16; }, 15000);
  var i0 = await P.i();
  ok(i0.diceCount === 1 && i0.gDice === 1, tag + '2 人開局 1 顆骰子生效', i0);
  /* 擺局面：手牌 5 張含重複、對手有房地、輪到我擲骰前 */
  await P.ev('(function(){var N=RichmanNet.state,g=N.g;clearTimeout(N.stepTimer);' +
    'var S=Richman.debug();S.anim=null;S.diceShown=null;S.evCard=null;S.animQueue=[];S.animTimers.forEach(clearTimeout);S.toast=null;S.sheet="";S.pick=null;' +
    'g.turn=N.me;g.turnIdx=g.order.indexOf(N.me);g.phase="roll";g.pending=null;g.roadblocks=[];' +
    'g.players.forEach(function(p){p.cash=20000;p.jail=0;p.hospital=0;p.bankrupt=false;p.god=null;p.deposit=0;p.loan=0});' +
    'g.tiles.forEach(function(t){if(t.type==="land"){t.owner=-1;t.level=0;t.sealed=0;t.buildCosts=[]}});' +
    'var lands=g.tiles.map(function(t,i){return t.type==="land"?i:-1}).filter(function(i){return i>=0});' +
    'var opp=1-N.me;g.tiles[lands[2]].owner=opp;g.tiles[lands[2]].level=2;g.tiles[lands[2]].buildCosts=[500,500];' +
    'g.players[N.me].pos=1;g.players[opp].pos=lands[4];g.players[opp].cards=["free"];' +
    'g.players[N.me].cards=["roadblock","roadblock","trap","demolish","seal"];' +
    'window.__pd={opp:opp,oppLand:lands[2],oppPos:lands[4]};' +
    'N.v=RichmanEngine.view(g,N.me);N.onChange()})()');
  await sleep(400);
  ok(await P.do('press("cards")'), tag + '開手牌');
  await sleep(400);
  var hand = await P.ev('(function(){var bs=[].slice.call(document.querySelectorAll(".rm-card"));' +
    'return {n:bs.length,labels:bs.map(function(b){return b.querySelector("b").textContent}),' +
    'allVis:bs.every(function(b){var r=b.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight&&r.left>=0&&r.right<=innerWidth})};})()');
  ok(hand.n === 5 && hand.allVis, tag + '手牌 5 張逐張全看得到（含重複路障×2）', hand);
  await P.shot('pickdice-2-hand5');
  /* 路障：進地圖選格模式 */
  await P.do('press("card","roadblock")'); await sleep(400);
  var pick1 = await P.ev('(function(){var S=Richman.debug();return {pick:S.pick,valid:document.querySelectorAll(".rm-tile.rm-valid").length,' +
    'bar:(document.querySelector(".rm-pickbar")||{}).textContent||"",sheet:!!document.querySelector(".rm-sheet")};})()');
  ok(pick1.pick && pick1.pick.kind === 'tile' && pick1.valid > 5 && /點地圖上亮起來的格子/.test(pick1.bar) && !pick1.sheet,
     tag + '路障進地圖選格：亮格＋提示條、無地名清單', pick1);
  await P.shot('pickdice-3-pick-tile');
  /* 點不可選的起點：提示原因、留在選格模式 */
  await P.ev('document.querySelector("[data-pick-tile=\\"0\\"]").click()'); await sleep(350);
  var bad1 = await P.i();
  ok(/起點不能放路障/.test(bad1.toast) && bad1.pick && bad1.pick.card === 'roadblock', tag + '點起點提示原因、不取消', bad1.toast);
  /* 點亮格放路障 */
  await P.ev('(function(){var e=document.querySelector(".rm-tile.rm-valid[data-pick-tile]");window.__pd.placed=Number(e.dataset.pickTile);e.click()})()');
  await sleep(500);
  var placed = await P.ev('(function(){var N=RichmanNet.state;return {rb:N.g.roadblocks,placed:window.__pd.placed,pick:Richman.debug().pick,' +
    'cards:N.g.players[N.me].cards.length};})()');
  ok(placed.rb.length === 1 && placed.rb[0].pos === placed.placed && !placed.pick && placed.cards === 4,
     tag + '點亮格放下路障、扣一張卡', placed);
  /* 拆屋取消：回手牌（等路障事件卡播完再開手牌） */
  await until(async function () { return !(await P.i()).anim; }, 12000);
  await P.do('press("cards")'); await sleep(300);
  await P.do('press("card","demolish")'); await sleep(350);
  var pick2 = await P.ev('(function(){return {pick:Richman.debug().pick,valid:document.querySelectorAll(".rm-tile.rm-valid").length}})()');
  ok(pick2.pick && pick2.pick.card === 'demolish' && pick2.valid === 1, tag + '拆屋只亮對手有房的那一格', pick2);
  await P.do('press("pick-cancel")'); await sleep(350);
  var cancelled = await P.ev('(function(){return {pick:Richman.debug().pick,sheet:!!document.querySelector(".rm-sheet")}})()');
  ok(!cancelled.pick && cancelled.sheet, tag + '取消選目標回手牌', cancelled);
  await P.do('press("sheet-close")'); await sleep(250);
  /* 陷害：地圖選人，點上方玩家列 */
  await P.do('press("cards")'); await sleep(300);
  await P.do('press("card","trap")'); await sleep(400);
  var pick3 = await P.ev('(function(){return {pick:Richman.debug().pick,pawnPick:document.querySelectorAll(".rm-pawn-pick").length,' +
    'rowPick:document.querySelectorAll(".rm-player-pick").length,bar:(document.querySelector(".rm-pickbar")||{}).textContent||""}})()');
  ok(pick3.pick && pick3.pick.kind === 'player' && pick3.pawnPick === 1 && pick3.rowPick === 1 && /棋子/.test(pick3.bar),
     tag + '陷害進地圖選人：棋子＋玩家列亮起', pick3);
  await P.shot('pickdice-4-pick-player');
  await P.ev('document.querySelector(".rm-player-pick").click()'); await sleep(600);
  var trapped = await P.ev('(function(){var N=RichmanNet.state;return {jail:N.g.players[window.__pd.opp].jail,pick:Richman.debug().pick}})()');
  ok(trapped.jail === 2 && !trapped.pick, tag + '點玩家列陷害成功進監獄', trapped);
  await until(async function () { return !(await P.i()).anim; }, 12000);
  /* 監獄無保釋：我進監獄，只剩服刑（＋免罪卡若有） */
  await P.ev('(function(){var N=RichmanNet.state,g=N.g;clearTimeout(N.stepTimer);' +
    'var S=Richman.debug();S.anim=null;S.police=null;S.diceShown=null;S.evCard=null;S.animQueue=[];S.animTimers.forEach(clearTimeout);S.sheet="";S.pick=null;' +
    'g.turn=N.me;g.phase="roll";g.pending=null;g.players[N.me].jail=2;g.players[N.me].cards=["seal"];' +
    'N.v=RichmanEngine.view(g,N.me);N.onChange()})()');
  await sleep(450); /* 服刑鈕在地圖中間按鈕組 */
  var jailUi = await P.ev('(function(){return {bail:!!document.querySelector("[data-rm=\\"bail\\"]"),' +
    'root:document.getElementById("rm-root").innerText.replace(/\\s+/g," ")};})()');
  ok(!jailUi.bail && /服刑（剩2）/.test(jailUi.root) && !/保釋/.test(jailUi.root),
     tag + '監獄無保釋按鈕、只剩服刑', jailUi.root.slice(0, 200));
  await P.shot('pickdice-5-jail-no-bail');
  await clean([P], tag);
}


async function rounds(mk) {
  var tag = '回合數：', P = await phone(mk, '回合甲', 20);
  var rVal = function () { return P.ev('(function(){var i=document.querySelector("[data-rm-rounds]");return i?{v:i.value,dis:i.disabled}:null})()'); };
  var setRounds = function (v) { return P.ev('(function(){var i=document.querySelector("[data-rm-rounds]");if(!i)return false;i.value=' + JSON.stringify(v) + ';i.dispatchEvent(new Event("change",{bubbles:true}));return true})()'); };
  await P.do('press("setup")');
  await P.do('press("pref-players",2)');
  ok((await rVal()).v === '30', tag + '2 人預設 30 回合', await rVal());
  await P.shot('rounds-setup-2p');
  await P.do('press("pref-players",3)');
  ok((await rVal()).v === '60', tag + '切 3 人預設 60', await rVal());
  await P.do('press("pref-players",4)');
  ok((await rVal()).v === '90', tag + '切 4 人預設 90', await rVal());
  await setRounds('45'); await sleep(200);
  ok((await rVal()).v === '45', tag + '手動輸入 45', await rVal());
  await P.do('press("pref-players",2)');
  ok((await rVal()).v === '30', tag + '切2人不帶入4人手動45（分開記）', await rVal());
  await P.do('press("pref-players",4)');
  ok((await rVal()).v === '45', tag + '切回4人帶入上次45', await rVal());
  await P.do('press("pref-players",2)');
  await setRounds('999'); await sleep(200);
  ok((await rVal()).v === '300', tag + '超過上限夾到 300', await rVal());
  await setRounds(''); await sleep(200);
  ok((await rVal()).v === '30', tag + '清空回 2 人預設 30', await rVal());
  await P.do('press("pref-rounds-unlimited")'); await sleep(200);
  var un = await rVal();
  var unBtn = await P.ev('(function(){var b=document.querySelector("[data-rm=\\"pref-rounds-unlimited\\"]");return b?b.getAttribute("aria-pressed"):null})()');
  ok(un.dis && unBtn === 'true', tag + '不限回合：輸入框停用＋按鈕亮起', { un: un, unBtn: unBtn });
  await P.shot('rounds-setup-unlimited');
  await P.do('press("solo")');
  ok(await until(async function () { var i = await P.i(); return i.phase === 'playing' && i.rounds === 0; }, 15000),
     tag + '單人不限回合開局 rounds=0', await P.i());
  await until(async function () { return !(await P.i()).anim; }, 30000); await sleep(300);
  var rootText = await P.ev('(function(){return document.getElementById("rm-root").innerText.replace(/\\s+/g," ")})()');
  ok(/不限回合/.test(rootText), tag + '遊戲畫面顯示不限回合', rootText.slice(0, 200));
  await P.shot('rounds-game-unlimited');
  await clean([P], tag);
  await leaveGame(P);
  /* 連線：房主改回合數（不限），房間列表與客人等待房都照房主設定，開局同步 */
  var A = await phone(mk, '房主甲', 20), B = await phone(mk, '客人乙', 20);
  await createRoom(A, 2, 0);
  var hostRounds = await A.ev('(function(){var i=document.querySelector("[data-rm-rounds=\\"room\\"]");return i?i.value:null})()');
  ok(hostRounds === '30', tag + '房主 2 人房預設 30 回合', hostRounds);
  await A.do('press("room-rounds-unlimited")'); await sleep(300);
  ok(await A.ev('RichmanNet.state.rounds') === 0, tag + '房主選不限回合');
  await A.shot('rounds-room-host');
  await B.do('press("rooms")'); await sleep(600);
  var listText = await B.ev('(function(){var p=document.getElementById("rm-panel");return p?p.innerText.replace(/\\s+/g," "):""})()');
  ok(/不限回合/.test(listText), tag + '房間列表顯示不限回合', listText.slice(0, 300));
  await B.shot('rounds-room-list');
  ok(await joinRoom(B, '房主甲'), tag + '客人加入房間');
  ok(await until(async function () { return await B.ev('RichmanNet.state.joined && RichmanNet.state.rounds===0'); }, 15000),
     tag + '客人等待房收到房主不限回合');
  var waitText = await B.ev('(function(){var p=document.getElementById("rm-panel");return p?p.innerText.replace(/\\s+/g," "):""})()');
  ok(/不限回合/.test(waitText), tag + '客人等待房畫面顯示不限回合', waitText.slice(0, 300));
  await A.do('press("net-start")');
  ok(await until(async function () {
    var is = await infos([A, B]);
    return is.every(function (x) { return x.phase === 'playing' && x.rounds === 0; });
  }, 15000), tag + '連線開局兩邊不限回合');
  await clean([A, B], tag);
  await leaveGame(B); await leaveGame(A);
}

/* 棋子閃現：擲骰/事件卡期間棋子停原地，逐格走才到目的地；連續取樣證明目的地不先出現 */
var FLASH_REC = '(function(seat){window.__flash=[];clearInterval(window.__flashT);window.__flashT=setInterval(function(){' +
  'var mv=document.getElementById("rm-moving-pawn");var pw=document.querySelector(".rm-pawn[data-seat=\'"+seat+"\']:not(.rm-pawn-moving)");' +
  'var tile=pw&&pw.closest("[data-info]")?Number(pw.closest("[data-info]").dataset.info):null;' +
  'var S=Richman.debug();window.__flash.push({tile:tile,moving:!!mv&&Number(mv.dataset.seat)===seat,' +
  'dice:!!S.diceShown,card:!!S.evCard,queue:S.animQueue.length});},50);return true})';
function flashCheck(samples, from, dest) {
  if (!Array.isArray(samples)) return { n: -1, raw: samples };
  var firstMoving = samples.findIndex(function (s) { return s.moving; });
  var before = firstMoving < 0 ? samples : samples.slice(0, firstMoving);
  return { n: samples.length, firstMoving: firstMoving,
    destBeforeMove: before.some(function (s) { return s.tile === dest; }),
    fromBeforeMove: before.some(function (s) { return s.tile === from; }),
    sawDiceOrCard: before.some(function (s) { return s.dice || s.card; }) };
}
async function flash(mk) {
  var tag = '閃現：', P = await phone(mk, '閃現甲', 1); // 真實時間
  await P.do('press("setup")'); await P.do('press("pref-players",2)'); await P.do('press("solo")');
  await until(async function () { var i = await P.i(); return i.phase === 'playing' && i.tiles === 16; }, 15000);
  await until(async function () { return !(await P.i()).anim; }, 30000);
  var setup = function (seatExpr, pos) {
    return P.ev('(function(){var N=RichmanNet.state,g=N.g;clearTimeout(N.stepTimer);' +
      'var S=Richman.debug();S.anim=null;S.police=null;S.diceShown=null;S.evCard=null;S.animQueue=[];S.animTimers.forEach(clearTimeout);' +
      'g.players.forEach(function(p){p.cash=20000;p.jail=0;p.hospital=0;p.bankrupt=false;p.god=null});' +
      'g.godsOnMap=[];g.roadblocks=[];g.pending=null;g.phase="roll";' +
      'var seat=' + seatExpr + ';g.turn=seat;g.turnIdx=g.order.indexOf(seat);g.players[seat].pos=' + pos + ';g.players[seat].cards=["dice"];' +
      'N.v=RichmanEngine.view(g,N.me);N.onChange();return seat})()');
  };
  /* 真人擲骰（找種子讓步數>=4）：骰子動畫期間棋子必須停在起點格 */
  var me = await setup('N.me', 2);
  await P.ev('(' + FLASH_REC + ')(' + me + ')');
  var steps = await P.ev('(function(){var N=RichmanNet.state,g=N.g;' +
    'for(var sd=1;sd<500;sd++){var c=JSON.parse(JSON.stringify(g));c.seed=sd;' +
    'var r=RichmanEngine.apply(c,N.me,{type:"roll"});var mv=r.events.filter(function(e){return e.type==="move"})[0];' +
    'if(mv&&mv.path.length>=4&&!c.pending){g.seed=sd;return mv.path.length}}return 0})()');
  ok(steps >= 4, tag + '真人擲骰步數 ' + steps);
  await P.ev('RichmanNet.act({type:"roll"})');
  await sleep(700); await P.shot('flash-1-dice-pawn-at-origin');
  await until(async function () { return !(await P.i()).anim; }, 20000); await sleep(300);
  var s1 = await P.ev('(function(){clearInterval(window.__flashT);return window.__flash})()');
  var dest1 = (2 + steps) % 16, c1 = flashCheck(s1, 2, dest1);
  ok(c1.fromBeforeMove && c1.sawDiceOrCard && !c1.destBeforeMove && c1.firstMoving > 0,
     tag + '真人擲骰期間棋子停原地、目的地不先出現', c1);
  /* 電腦移動（遙控骰子事件卡期間同理） */
  var ai = await setup('(N.me+1)%2', 5);
  await P.ev('(' + FLASH_REC + ')(' + ai + ')');
  await P.ev('(function(){var N=RichmanNet.state,g=N.g;RichmanEngine.apply(g,' + ai + ',{type:"card",card:"dice",steps:6});' +
    'N.v=RichmanEngine.view(g,N.me);N.onChange()})()');
  await sleep(700); await P.shot('flash-2-ai-card-pawn-at-origin');
  await until(async function () { return !(await P.i()).anim; }, 20000); await sleep(300);
  var s2 = await P.ev('(function(){clearInterval(window.__flashT);return window.__flash})()');
  var c2 = flashCheck(s2, 5, 11);
  ok(c2.fromBeforeMove && !c2.destBeforeMove && c2.firstMoving > 0,
     tag + '電腦移動前棋子停原地、目的地不先出現', c2);
  await clean([P], tag);
  await leaveGame(P);
  /* 連線客人＋觀戰者看房主移動 */
  var A = await phone(mk, '閃現房主', 1), B = await phone(mk, '閃現客人', 1), C = await phone(mk, '閃現觀戰', 1);
  await createRoom(A, 4, 0);
  await joinRoom(B, '閃現房主');
  await until(async function () { return (await infos([A, B])).every(function (x) { return x.joined && x.seats.length === 2; }); });
  await A.do('press("net-start")');
  await until(async function () { return (await infos([A, B])).every(function (x) { return x.phase === 'playing'; }); });
  await until(async function () { return !(await A.i()).anim; }, 30000);
  ok(await joinRoom(C, '閃現房主'), tag + '觀戰者進房');
  ok(await until(async function () { var i = await C.i(); return i.joined && i.me === -1 && i.phase === 'playing'; }), tag + '觀戰身分');
  var aSeat = (await A.i()).me;
  await A.ev('(function(){var N=RichmanNet.state,g=N.g;clearTimeout(N.stepTimer);' +
    'g.players.forEach(function(p){p.cash=20000;p.jail=0;p.hospital=0;p.bankrupt=false;p.god=null});' +
    'g.godsOnMap=[];g.roadblocks=[];g.pending=null;g.phase="roll";g.turn=N.me;g.turnIdx=g.order.indexOf(N.me);' +
    'g.players[N.me].pos=3;g.players[N.me].cards=["dice"];N.v=RichmanEngine.view(g,N.me);N.onChange()})()');
  await sleep(800);
  await B.ev('(' + FLASH_REC + ')(' + aSeat + ')');
  await C.ev('(' + FLASH_REC + ')(' + aSeat + ')');
  await A.ev('RichmanNet.act({type:"card",card:"dice",steps:7})');
  await sleep(800); await B.shot('flash-3-guest-view'); await C.shot('flash-4-spectator-view');
  await until(async function () { return !(await B.i()).anim && !(await C.i()).anim; }, 30000); await sleep(300);
  var sB = await B.ev('(function(){clearInterval(window.__flashT);return window.__flash})()');
  var sC = await C.ev('(function(){clearInterval(window.__flashT);return window.__flash})()');
  var cB = flashCheck(sB, 3, 10), cC = flashCheck(sC, 3, 10);
  ok(cB.fromBeforeMove && !cB.destBeforeMove && cB.firstMoving > 0, tag + '連線客人畫面無閃現', cB);
  ok(cC.fromBeforeMove && !cC.destBeforeMove && cC.firstMoving > 0, tag + '觀戰者畫面無閃現', cC);
  await clean([A, B, C], tag);
  await leaveGame(C); await leaveGame(B); await leaveGame(A);
}


/* ---------- 版面：直向滿屏＋細玩家列＋行動收合＋對手卡片＋物價/神明設定 ---------- */
async function layout(mk) {
  var tag = '版面：', P = await phone(mk, '版面甲', 20);
  await until(async function () { return await P.ev('!!window.RichmanAssets'); }, 15000);
  await P.do('press("setup")'); await P.do('press("pref-players",2)');
  await P.do('press("pref-price",2)');
  await P.do('press("pref-gods-none")'); await P.do('press("pref-god","wealth")'); await P.do('press("pref-god","poor")');
  var setupUi = await P.ev('(function(){return {price:document.querySelector("[data-rm=\\"pref-price\\"][aria-pressed=\\"true\\"]").dataset.v,' +
    'gods:[].slice.call(document.querySelectorAll("[data-rm=\\"pref-god\\"][aria-pressed=\\"true\\"]")).map(function(b){return b.dataset.v}),' +
    'panel:document.getElementById("rm-panel").innerText.replace(/\\s+/g," ")}})()');
  ok(setupUi.price === '2' && JSON.stringify(setupUi.gods) === JSON.stringify(['wealth','poor']) && /物價指數起始倍數/.test(setupUi.panel) && /會出現的神明/.test(setupUi.panel),
     tag + '開房設定物價2倍＋神明勾選財神窮神', setupUi);
  await P.shot('layout-4-setup');
  await P.do('press("solo")');
  await until(async function () { var i = await P.i(); return i.phase === 'playing' && i.tiles === 16; }, 15000);
  var i0 = await P.i();
  ok(i0.gPriceMult === 2 && JSON.stringify(i0.gGodsEnabled) === JSON.stringify(['wealth','poor']),
     tag + '單人開局物價/神明設定生效', i0);
  /* 擺滿載局面 */
  await P.ev('(function(){var N=RichmanNet.state,g=N.g;clearTimeout(N.stepTimer);' +
    'var S=Richman.debug();S.anim=null;S.police=null;S.diceShown=null;S.evCard=null;S.animQueue=[];S.animTimers.forEach(clearTimeout);S.toast=null;S.sheet="";S.pick=null;S.actionOpen=false;' +
    'g.turn=N.me;g.turnIdx=g.order.indexOf(N.me);g.phase="roll";g.pending=null;g.round=8;' +
    'g.players.forEach(function(p,i){p.cash=i===N.me?12400:9800;p.jail=0;p.hospital=0;p.bankrupt=false;p.deposit=i===N.me?0:1000;p.loan=0});' +
    'var opp=1-N.me;g.players[N.me].pos=3;g.players[opp].pos=9;' +
    'g.players[N.me].cards=["dice","roadblock","steal"];g.players[opp].cards=["trap","turtle","deed","roadblock"];' +
    'g.tiles.forEach(function(t){if(t.type==="land"){t.owner=-1;t.level=0;t.sealed=0;t.buildCosts=[]}});' +
    'var lands=g.tiles.map(function(t,i){return t.type==="land"?i:-1}).filter(function(i){return i>=0});' +
    'lands.forEach(function(idx,k){if(k%4!==3){var t=g.tiles[idx];t.owner=k%2;t.level=(k%4);t.buildCosts=[];for(var j=0;j<t.level;j++)t.buildCosts.push(500)}});' +
    'g.godsOnMap=[{type:"wealth",pos:lands[5]}];g.roadblocks=[{pos:lands[7],owner:opp}];' +
    'window.__layout={opp:opp};N.v=RichmanEngine.view(g,N.me);N.onChange()})()');
  await sleep(500);
  var main = await P.ev('(function(){var wrap=document.querySelector(".rm-mapwrap").getBoundingClientRect();' +
    'var players=[].slice.call(document.querySelectorAll(".rm-player")).map(function(e){return e.getBoundingClientRect().height});' +
    'var tiles=[].slice.call(document.querySelectorAll(".rm-tile"));' +
    'var labels=tiles.map(function(e){return e.innerText.replace(/\\s+/g," ")});' +
    'return {wrap:{w:wrap.width,h:wrap.height,bottom:wrap.bottom},vh:innerHeight,players:players,' +
    'fab:!!document.querySelector(".rm-fabgroup"),panel:!!document.querySelector(".rm-action-panel"),' +
    'bottomBar:!!document.querySelector(".rm-bottom"),labels:labels,' +
    'allTilesIn:tiles.every(function(e){var r=e.getBoundingClientRect();return r.left>=wrap.left-1&&r.right<=wrap.right+1&&r.top>=wrap.top-1&&r.bottom<=wrap.bottom+1})}})()');
  ok(main.wrap.h > main.wrap.w && main.wrap.bottom > main.vh - 24 && main.allTilesIn && main.fab && !main.panel && !main.bottomBar,
     tag + '主畫面地圖滿屏到最下方、2人骰子卡片直接在地圖中間、無底部列', main);
  ok(main.players.every(function (h) { return h <= 44; }), tag + '上方玩家列變細一行', main.players);
  ok(main.labels.some(function (x) { return /\$/.test(x); }), tag + '格子標籤價格看得到', main.labels);
  await P.shot('layout-1-main');
  /* 2人骰子+卡片直接可按，不用先展開 */
  var opened = await P.ev('(function(){var g=document.querySelector(".rm-fabgroup");return {panel:!!g,roll:!!document.querySelector("[data-rm=\\"roll\\"]"),' +
    'cards:!!document.querySelector("[data-rm=\\"cards\\"]"),assets:!!document.querySelector("[data-rm=\\"assets\\"]"),' +
    'text:g?g.innerText.replace(/\\s+/g," "):""}})()');
  ok(opened.panel && opened.roll && opened.cards && opened.assets, tag + '2人骰子/卡片/資產直接在地圖中間', opened);
  await P.shot('layout-2-action');
  /* 點對手看卡片 */
  await P.ev('document.querySelectorAll(".rm-player")[window.__layout.opp].click()'); await sleep(400);
  var oppInfo = await P.ev('(function(){var sh=document.querySelector(".rm-sheet");return {text:sh?sh.innerText.replace(/\\s+/g," "):"",chips:document.querySelectorAll(".rm-cardchip").length}})()');
  ok(/他身上的卡片（4 張）/.test(oppInfo.text) && /陷害卡/.test(oppInfo.text) && /烏龜卡/.test(oppInfo.text) && oppInfo.chips === 4,
     tag + '點對手看得到他的卡片', oppInfo);
  await P.shot('layout-3-opponent');
  await P.do('press("sheet-close")');
  var fit = await P.do('fit()');
  ok(fit && !fit.out.length, tag + '版面不超出', fit);
  await clean([P], tag);
  /* 連線：房主改物價/神明，客人等待房跟著顯示 */
  await leaveGame(P); await P.enter(); await until(function () { return P.do('has("rooms")'); });
  await createRoom(P, 2, 60);
  await P.do('press("room-price",3)'); await P.do('press("room-gods-none")'); await P.do('press("room-god","land")');
  await sleep(300);
  var Q = await phone(mk, '版面乙', 20);
  ok(await joinRoom(Q, '版面甲'), tag + '客人加入');
  ok(await until(async function () { var i = await Q.i(); return i.joined && i.priceMult === 3 && JSON.stringify(i.godsEnabled) === JSON.stringify(['land']); }, 15000),
     tag + '客人照房主物價3倍＋只開土地公', await Q.i());
  var qPanel = (await Q.i()).panel;
  ok(/物價 3 倍起/.test(qPanel) && /土地公/.test(qPanel), tag + '客人等待房顯示物價/神明', qPanel.slice(0, 300));
  await P.do('press("net-start")');
  ok(await until(async function () { var i = await Q.i(); return i.phase === 'playing' && i.gPriceMult === 3 && JSON.stringify(i.gGodsEnabled) === JSON.stringify(['land']); }, 15000),
     tag + '連線開局設定生效', await Q.i());
  await clean([P, Q], tag);
}


/* ---------- 2人六項：選色/選單滑到底/大棋子/整格塗色/卡片時機自動結束/可拖骰子卡片 ---------- */
async function twoplayer(mk) {
  var tag = '2人六項：', P = await phone(mk, '兩人甲', 20);
  await until(async function () { return await P.ev('!!window.RichmanAssets'); }, 15000);
  await P.do('press("setup")'); await P.do('press("pref-players",2)'); await P.do('press("pref-color","pink")');
  var setupUi = await P.ev('(function(){var c=document.querySelector("#rm-panel .st-card");' +
    'var before={color:document.querySelector("[data-rm=\\"pref-color\\"][aria-pressed=\\"true\\"]").dataset.v,scrollable:c.scrollHeight>c.clientHeight};' +
    'c.scrollTop=c.scrollHeight;var start=document.querySelector("[data-rm=\\"solo\\"]");var r=start.getBoundingClientRect();' +
    'return Object.assign(before,{atBottom:Math.abs(c.scrollTop-(c.scrollHeight-c.clientHeight))<3,startVisible:r.bottom<=innerHeight&&r.top>=0})})()');
  ok(setupUi.color === 'pink' && setupUi.scrollable && setupUi.atBottom && setupUi.startVisible,
     tag + '選代表色粉紅、選單可滑到底開始鈕看得到', setupUi);
  await P.shot('twoplayer-1-setup-bottom');
  await P.do('press("solo")');
  await until(async function () { var i = await P.i(); return i.phase === 'playing' && i.tiles === 16; }, 15000);
  await P.ev('(function(){var N=RichmanNet.state,g=N.g;clearTimeout(N.stepTimer);' +
    'var S=Richman.debug();S.anim=null;S.police=null;S.diceShown=null;S.evCard=null;S.animQueue=[];S.animTimers.forEach(clearTimeout);S.sheet="";S.pick=null;' +
    'g.turn=N.me;g.turnIdx=g.order.indexOf(N.me);g.phase="roll";g.pending=null;' +
    'var lands=g.tiles.map(function(t,i){return t.type==="land"?i:-1}).filter(function(i){return i>=0});' +
    'lands.slice(0,3).forEach(function(idx,k){g.tiles[idx].owner=N.me;g.tiles[idx].level=[1,2,4][k]});' +
    'lands.slice(3,6).forEach(function(idx,k){g.tiles[idx].owner=1-N.me;g.tiles[idx].level=[3,1,0][k]});' +
    'g.tiles[lands[4]].sealed=2;g.players[N.me].pos=lands[1];g.players[1-N.me].pos=lands[4];' +
    'g.players[N.me].cards=["free","turtle","deed"];g.players[N.me].god={type:"wealth",left:3};' +
    'N.v=RichmanEngine.view(g,N.me);N.onChange()})()');
  await sleep(500);
  var ui = await P.ev('(function(){var N=RichmanNet.state,v=N.v;var pawn=document.querySelector(".rm-pawn");var head=document.querySelector(".rm-pawn-head");' +
    'var owned=[].slice.call(document.querySelectorAll(".rm-tile.rm-owned-full"));' +
    'return {myColor:v.players[N.me].color,oppColor:v.players[1-N.me].color,pawnW:pawn?pawn.getBoundingClientRect().width:0,' +
    'headW:head?head.getBoundingClientRect().width:0,ownedFull:owned.length,' +
    'ownedBg:owned.map(function(e){return getComputedStyle(e).backgroundColor}),' +
    'fab:!!document.querySelector(".rm-fabgroup"),actionFab:!!document.querySelector(".rm-action-fab"),' +
    'roll:!!document.querySelector(".rm-fabgroup [data-rm=\\"roll\\"]"),cards:!!document.querySelector(".rm-fabgroup [data-rm=\\"cards\\"]")}})()');
  ok(ui.myColor === 'pink' && ui.oppColor !== 'pink' && ui.pawnW >= 40 && ui.headW >= 30 && ui.ownedFull >= 6 && ui.fab && !ui.actionFab && ui.roll && ui.cards,
     tag + '代表色生效不撞、大棋子、整格塗色、骰子卡片在地圖中間', ui);
  await P.shot('twoplayer-2-game');
  var drag = await P.ev('(function(){var g=document.querySelector(".rm-fabgroup");var r=g.getBoundingClientRect();' +
    'var x=r.left+r.width/2,y=r.top+10;var before={left:g.style.left,top:g.style.top,turn:RichmanNet.state.v.turn,ply:RichmanNet.state.v.ply};' +
    'function pe(type,cx,cy){g.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerId:99,clientX:cx,clientY:cy}))}' +
    'pe("pointerdown",x,y);pe("pointermove",x,y+70);pe("pointerup",x,y+70);' +
    'var g2=document.querySelector(".rm-fabgroup");return {before:before,after:{left:g2.style.left,top:g2.style.top,turn:RichmanNet.state.v.turn,ply:RichmanNet.state.v.ply},' +
    'saved:localStorage.getItem("catmj-richman-fab")}})()');
  ok(drag.before.top !== drag.after.top && drag.before.ply === drag.after.ply && !!drag.saved,
     tag + '骰子卡片整組可拖曳、記住位置、不誤觸', drag);
  await P.shot('twoplayer-3-fab-dragged');
  await P.ev('(function(){var N=RichmanNet.state,g=N.g;var lands=g.tiles.map(function(t,i){return t.type==="land"?i:-1}).filter(function(i){return i>=0});' +
    'g.phase="act";g.pending={kind:"freeCard",tile:lands[3],owner:1-N.me,rent:860};g.players[N.me].pos=lands[3];' +
    'N.v=RichmanEngine.view(g,N.me);N.onChange()})()');
  await sleep(400);
  var freeUi = await P.ev('(function(){return {text:(document.querySelector(".rm-pending")||{}).innerText||"",btn:!!document.querySelector("[data-rm=\\"free-card\\"]")}})()');
  ok(freeUi.btn && /要用免費卡嗎/.test(freeUi.text), tag + '免費卡觸發跳出詢問', freeUi);
  await P.shot('twoplayer-4-free-card');
  await clean([P], tag);
  await leaveGame(P);
}

/* ---------- 存檔5格＋歷程（地圖中間按鈕組） ---------- */
async function saves(mk) {
  var tag = 'saves：', P = await phone(mk, '存檔甲', 20);
  await P.ev('localStorage.removeItem("catmj-richman-saves")');
  await P.do('press("setup")'); await P.do('press("pref-players",2)'); await P.do('press("solo")');
  ok(await until(async function () { var i = await P.i(); return i.phase === 'playing' && i.tiles === 16; }), tag + '2人單人開局');
  await until(async function () { return !(await P.i()).anim; }, 30000);
  ok(await P.do('has("history")'), tag + '歷程按鈕在地圖中間按鈕組');
  await P.shot('saves-1-fab-history');
  await P.do('press("history")'); await sleep(400);
  var hist = await P.ev('(function(){var h=document.querySelector(".rm-history");return {rows:h?h.children.length:0,text:h?h.innerText.slice(0,300):"",panel:(document.getElementById("rm-panel")||{}).innerText||""}})()');
  ok(hist.rows > 0 && /最新在最上面/.test(hist.panel), tag + '歷程清單打開、最新在上', hist);
  await P.shot('saves-2-history');
  await P.do('press("close")'); await sleep(300);
  await P.do('press("menu")'); await sleep(300);
  ok(await P.do('press("saves")'), tag + '選單進存檔');
  await sleep(300);
  var panel1 = (await P.i()).panel;
  ok(/存檔 1/.test(panel1) && /存檔 5/.test(panel1) && /最多/.test(panel1), tag + '5格都看得到', panel1.slice(0, 200));
  await P.shot('saves-3-slots-empty');
  await P.do('press("save-slot",0)'); await sleep(400);
  var after = await P.ev('RichmanNet.saveSlots()');
  ok(after[0] && after[0].playerCount === 2, tag + '存入第1格', after);
  await P.shot('saves-4-saved');
  await P.do('press("save-slot",0)'); await sleep(300);
  ok(/覆蓋存檔 1/.test((await P.i()).panel), tag + '覆蓋先確認');
  await P.do('press("save-cancel")'); await sleep(200);
  await P.do('press("delete-slot",0)'); await sleep(300);
  ok(/刪除存檔 1/.test((await P.i()).panel), tag + '刪除先確認');
  await P.do('press("save-cancel")'); await sleep(200);
  await P.do('press("load-slot",0)'); await sleep(300);
  ok(/讀取存檔 1/.test((await P.i()).panel), tag + '讀檔先確認');
  await P.do('press("save-confirm",0)'); await sleep(600);
  var i2 = await P.i();
  ok(i2.phase === 'playing' && i2.tiles === 16, tag + '讀檔回到遊戲', i2);
  await clean([P], tag);
  await leaveGame(P);
}

/* ---------- 設定依2/3/4人分開記（畫面切換） ---------- */
async function prefcount(mk) {
  var tag = '分人數設定：', P = await phone(mk, '設定甲', 20);
  await P.ev('localStorage.removeItem("catmj-richman-pref")');
  await P.do('press("setup")');
  var ui = function () { return P.ev('(function(){function pr(a){var b=document.querySelector("[data-rm=\\""+a+"\\"][aria-pressed=\\"true\\"]");return b?b.dataset.v:null}' +
    'return {players:pr("pref-players"),color:pr("pref-color"),dice:pr("pref-dice"),price:pr("pref-price"),bank:pr("pref-bank"),level:pr("pref-level"),secs:pr("pref-secs"),' +
    'gods:[].slice.call(document.querySelectorAll("[data-rm=\\"pref-god\\"][aria-pressed=\\"true\\"]")).map(function(b){return b.dataset.v}),' +
    'rounds:document.querySelector("[data-rm-rounds]").value,cash:document.querySelector("[data-rm-cash]").value}})()'); };
  var setIn = function (sel, v) { return P.ev('(function(){var i=document.querySelector("' + sel + '");i.value=' + JSON.stringify(v) + ';i.dispatchEvent(new Event("change",{bubbles:true}))})()'); };
  await P.do('press("pref-players",2)'); await P.do('press("pref-color","pink")'); await P.do('press("pref-dice",2)');
  await P.do('press("pref-price",3)'); await P.do('press("pref-level",3)'); await P.do('press("pref-secs",30)');
  await P.do('press("pref-gods-none")'); await P.do('press("pref-god","wealth")');
  await setIn('[data-rm-rounds]', '11'); await sleep(200); await setIn('[data-rm-cash]', '21000'); await sleep(200);
  await P.do('press("pref-players",3)'); await sleep(200);
  var u3 = await ui();
  ok(u3.players === '3' && u3.rounds === '60' && u3.cash === '30000' && u3.bank === '0' && u3.color !== 'pink',
     tag + '切3人不帶入2人設定', u3);
  await P.do('press("pref-bank",1)'); await P.do('press("pref-color","blue")'); await P.do('press("pref-dice",1)');
  await P.do('press("pref-price",2)'); await P.do('press("pref-level",1)'); await P.do('press("pref-secs",0)');
  await setIn('[data-rm-rounds]', '33'); await sleep(200); await setIn('[data-rm-cash]', '33000'); await sleep(200);
  await P.do('press("pref-players",4)'); await sleep(200);
  await P.do('press("pref-color","green")'); await setIn('[data-rm-rounds]', '44'); await sleep(200);
  await P.do('press("pref-players",2)'); await sleep(200);
  var u2 = await ui();
  ok(u2.rounds === '11' && u2.cash === '21000' && u2.color === 'pink' && u2.dice === '2' && u2.price === '3' && u2.level === '3' && u2.secs === '30' && JSON.stringify(u2.gods) === '["wealth"]',
     tag + '切回2人全部帶入上次', u2);
  await P.shot('prefcount-2p');
  await P.do('press("pref-players",3)'); await sleep(200);
  u3 = await ui();
  ok(u3.rounds === '33' && u3.cash === '33000' && u3.color === 'blue' && u3.dice === '1' && u3.price === '2' && u3.bank === '1' && u3.level === '1' && u3.secs === '0',
     tag + '切回3人全部帶入上次（含銀行開）', u3);
  await P.shot('prefcount-3p');
  await P.do('press("pref-players",4)'); await sleep(200);
  var u4 = await ui();
  ok(u4.rounds === '44' && u4.color === 'green' && u4.bank === '0', tag + '切回4人帶入上次、銀行不被3人污染', u4);
  await P.shot('prefcount-4p');
  /* 重開設定（下次開房）仍帶入最後人數 */
  await P.do('press("ready")'); await sleep(200); await P.do('press("setup")'); await sleep(200);
  ok((await ui()).players === '4' && (await ui()).rounds === '44', tag + '重開設定帶入上次人數與設定', await ui());
  await clean([P], tag);
}

/* ---------- 設定頁連按不跳頂（自選卡＋／−、神明、房間設定） ---------- */
async function scrollfix(mk) {
  var tag = '設定不跳頂：', P = await phone(mk, '捲動甲', 20);
  await P.ev('localStorage.removeItem("catmj-richman-pref")');
  await P.do('press("setup")'); await P.do('press("pref-startmode",1)'); await sleep(200);
  var scrollToBtn = function (a, v) { return P.ev('(function(){var c=document.querySelector("#rm-panel .st-card");' +
    'var b=document.querySelector("[data-rm=\\"' + a + '\\"]' + (v ? '[data-v=\\"' + v + '\\"]' : '') + '");' +
    'c.scrollTop=Math.max(0,b.offsetTop-200);return c.scrollTop})()'); };
  var scrollTop = function () { return P.ev('document.querySelector("#rm-panel .st-card").scrollTop'); };
  var y0 = await scrollToBtn('pref-startcard-plus', 'missile');
  ok(y0 > 100, tag + '先捲到自選卡區', y0);
  for (var c of ['missile', 'missile', 'deed', 'turtle']) { await P.do('press("pref-startcard-plus","' + c + '")'); await sleep(120); }
  var y1 = await scrollTop();
  ok(Math.abs(y1 - y0) <= 2, tag + '自選卡連按4張捲動不跳', { y0: y0, y1: y1 });
  await P.do('press("pref-startcard-minus","missile")'); await sleep(120);
  ok(Math.abs((await scrollTop()) - y0) <= 2, tag + '自選卡按−不跳', await scrollTop());
  await P.shot('scrollfix-startcards');
  var y2 = await scrollToBtn('pref-god', 'wealth');
  await P.do('press("pref-god","wealth")'); await sleep(120); await P.do('press("pref-god","wealth")'); await sleep(120);
  ok(Math.abs((await scrollTop()) - y2) <= 2, tag + '神明勾選連按不跳', { y2: y2, y: await scrollTop() });
  /* 房間設定（房主）：NET.setRoom 觸發重畫同樣不跳 */
  await P.do('press("ready")'); await sleep(200); await P.do('press("rooms")'); await sleep(200); await P.do('press("create")');
  await until(async function () { var i = await P.i(); return i.phase === 'room' && i.host; }, 15000);
  await sleep(300);
  var y3 = await scrollToBtn('room-startcard-plus', 'missile');
  for (var c2 of ['missile', 'deed']) { await P.do('press("room-startcard-plus","' + c2 + '")'); await sleep(250); }
  ok(Math.abs((await scrollTop()) - y3) <= 2, tag + '房間自選卡連按不跳', { y3: y3, y: await scrollTop() });
  await P.shot('scrollfix-room');
  await clean([P], tag);
}

/* ---------- 3/4人比照2人滿載 ---------- */
async function threefour(mk) {
  var tag = '3/4人：', P = await phone(mk, '三四甲', 20);
  await until(async function () { return await P.ev('!!window.RichmanAssets'); }, 15000);
  for (var n of [3, 4]) {
    for (var bank of [0, 1]) {
      await P.do('press("setup")'); await P.do('press("pref-players",' + n + ')');
      await P.do('press("pref-color","pink")'); await P.do('press("pref-bank",' + bank + ')'); await sleep(200);
      var setupUi = await P.ev('(function(){var c=document.querySelector("#rm-panel .st-card");c.scrollTop=c.scrollHeight;' +
        'var st=document.querySelector("[data-rm=\\"solo\\"]");var r=st.getBoundingClientRect();' +
        'return {bank:(document.querySelector("[data-rm=\\"pref-bank\\"][aria-pressed=\\"true\\"]")||{}).dataset.v,' +
        'color:(document.querySelector("[data-rm=\\"pref-color\\"][aria-pressed=\\"true\\"]")||{}).dataset.v,' +
        'startVisible:r.bottom<=innerHeight&&r.top>=0,panel:document.getElementById("rm-panel").innerText}})()');
      ok(setupUi.bank === String(bank) && setupUi.color === 'pink' && setupUi.startVisible && /分開記/.test(setupUi.panel),
         tag + n + '人設定銀行' + bank + '/選色/滑到底', setupUi.bank);
      await P.shot('threefour-' + n + 'p-setup-bank' + bank);
      await P.do('press("solo")');
      await until(async function () { var i = await P.i(); return i.phase === 'playing' && i.tiles === (n === 3 ? 24 : 32); }, 15000);
      await until(async function () { return !(await P.i()).anim; }, 30000);
      /* 擺滿載：整區集滿、多人有地有房、卡片、神明 */
      await P.ev('(function(){var N=RichmanNet.state,g=N.g;clearTimeout(N.stepTimer);' +
        'var S=Richman.debug();S.anim=null;S.police=null;S.diceShown=null;S.evCard=null;S.animQueue=[];S.animTimers.forEach(clearTimeout);S.sheet="";S.pick=null;S.opening=null;' +
        'g.turn=N.me;g.turnIdx=g.order.indexOf(N.me);g.phase="roll";g.pending=null;g.round=8;' +
        'g.players.forEach(function(p,i){p.cash=9000+i*3000;p.jail=0;p.hospital=0;p.bankrupt=false;p.god=i===1?{type:"wealth",left:3}:null;' +
        'p.cards=i===N.me?["dice","free","deed","turtle","sendgod"]:["trap","seal","steal"]});' +
        'var lands=g.tiles.map(function(t,i){return t.type==="land"?i:-1}).filter(function(i){return i>=0});' +
        'lands.forEach(function(idx,k){var t=g.tiles[idx];t.owner=k%5===4?-1:k%' + n + ';t.level=k%5;t.sealed=k===6?2:0;t.buildCosts=[];for(var j=0;j<t.level;j++)t.buildCosts.push(500)});' +
        'var d0=g.tiles[lands[0]].district;lands.forEach(function(idx){if(g.tiles[idx].district===d0){g.tiles[idx].owner=N.me;g.tiles[idx].level=2}});' +
        'g.players.forEach(function(p,i){p.pos=lands[(i*3)%lands.length]});' +
        'g.godsOnMap=[{type:"land",pos:lands[5]}];g.roadblocks=[{pos:lands[7],owner:1}];' +
        'N.v=RichmanEngine.view(g,N.me);N.onChange()})()');
      await sleep(600);
      var ui = await P.ev('(function(){var N=RichmanNet.state,v=N.v;var counts={};v.tiles.forEach(function(t){counts[t.type]=(counts[t.type]||0)+1});' +
        'var pawn=document.querySelector(".rm-pawn");var wrap=document.querySelector(".rm-mapwrap").getBoundingClientRect();' +
        'var tiles=[].slice.call(document.querySelectorAll(".rm-tile"));' +
        'return {counts:counts,bankEnabled:v.bankEnabled,myColor:v.players[N.me].color,' +
        'colors:v.players.map(function(p){return p.color}),pawnW:pawn?pawn.getBoundingClientRect().width:0,' +
        'ownedFull:document.querySelectorAll(".rm-tile.rm-owned-full").length,' +
        'fullLabel:[].slice.call(document.querySelectorAll(".rm-tile")).some(function(e){return /集滿×2/.test(e.innerText)}),' +
        'fab:!!document.querySelector(".rm-fabgroup"),actionFab:!!document.querySelector(".rm-action-fab"),' +
        'fabBtns:["roll","cards","assets","history"].filter(function(a){return document.querySelector(".rm-fabgroup [data-rm=\\""+a+"\\"]")}),' +
        'players:[].slice.call(document.querySelectorAll(".rm-player")).map(function(e){return e.getBoundingClientRect().height}),' +
        'wrapBottom:wrap.bottom,vh:innerHeight,allIn:tiles.every(function(e){var r=e.getBoundingClientRect();return r.left>=wrap.left-1&&r.right<=wrap.right+1&&r.top>=wrap.top-1&&r.bottom<=wrap.bottom+1})}})()');
      var landWant = n === 3 ? (bank ? 19 : 20) : (bank ? 27 : 28);
      ok(ui.counts.land === landWant && ui.counts.chance === 1 && ui.counts.fate === 1 && !!ui.counts.bank === !!bank && ui.bankEnabled === !!bank,
         tag + n + '人銀行' + bank + '土地' + landWant + '機會命運各一', ui.counts);
      ok(ui.myColor === 'pink' && new Set(ui.colors).size === n && ui.ownedFull >= 6 && ui.fullLabel,
         tag + n + '人代表色不撞/整格塗色/集滿×2', ui);
      ok(ui.fab && !ui.actionFab && ui.fabBtns.length === 4 && ui.wrapBottom > ui.vh - 24 && ui.allIn && ui.players.every(function (h) { return h <= 44; }),
         tag + n + '人滿屏/中間按鈕組四鈕/玩家列細', ui);
      ok(ui.pawnW >= (n === 3 ? 30 : 22) && ui.pawnW <= (n === 3 ? 40 : 30), tag + n + '人棋子大小 ' + Math.round(ui.pawnW), ui.pawnW);
      await P.shot('threefour-' + n + 'p-bank' + bank);
      var fit = await P.do('fit()');
      ok(fit && !fit.out.length && fit.pawns === n, tag + n + '人版面不超出', fit);
      ok(masked(await P.i()), tag + n + '人對手卡片公開');
      await leaveGame(P); await P.enter();
      await until(function () { return P.do('has("setup")'); });
    }
  }
  await clean([P], tag);
}


/* ---------- 卡片特效一次版＋鏡頭模式（固定不動／跟隨拉近） ---------- */
async function cardfx(mk) {
  var tag = '卡片特效：', P = await phone(mk, '特效甲', 20);
  await until(async function () { return await P.ev('!!window.RichmanAssets'); }, 15000);
  await P.do('press("setup")'); await P.do('press("pref-players",2)'); await P.do('press("solo")');
  await until(async function () { var i = await P.i(); return i.phase === 'playing' && i.tiles === 16; }, 15000);
  await until(async function () { return !(await P.i()).anim; }, 30000);
  var target = await P.ev('(function(){var N=RichmanNet.state,g=N.g;clearTimeout(N.stepTimer);' +
    'var S=Richman.debug();S.anim=null;S.police=null;S.diceShown=null;S.evCard=null;S.cardFx=null;S.animQueue=[];S.animTimers.forEach(clearTimeout);S.sheet="";S.pick=null;S.opening=null;' +
    'g.turn=N.me;g.turnIdx=g.order.indexOf(N.me);g.phase="roll";g.pending=null;g.round=5;' +
    'var lands=g.tiles.map(function(t,i){return t.type==="land"?i:-1}).filter(function(i){return i>=0});' +
    'lands.forEach(function(idx,k){var t=g.tiles[idx];t.owner=k%3===0?1-N.me:-1;t.level=k%3===0?3:0;t.sealed=0;t.buildCosts=[];for(var j=0;j<t.level;j++)t.buildCosts.push(500)});' +
    'g.players[N.me].cards=["demolish","equalize","turtle"];g.players[N.me].cash=12000;g.players[1-N.me].cash=8000;g.players[1-N.me].cards=["free"];' +
    'N.v=RichmanEngine.view(g,N.me);N.onChange();return lands[0]})()');
  await sleep(500);
  var reset0 = await P.ev('(function(){var bs=[].slice.call(document.querySelectorAll(".rm-mapctl button"));var w=document.querySelector(".rm-mapwrap").getBoundingClientRect();var r=bs[1].getBoundingClientRect();var fab=document.getElementById("rm-fabgroup"),hist=document.querySelector("[data-rm=history]");return {text:bs.map(function(b){return b.innerText}).join("/"),on:bs.map(function(b){return b.getAttribute("aria-pressed")}).join("/"),mode:Richman.debug().map.mode,inFab:!!(fab&&fab.contains(bs[0])),belowHist:!!(hist&&r.top>=hist.getBoundingClientRect().bottom-2)}})()');
  ok(reset0.text === '固定鏡頭/跟隨目標' && reset0.on === 'true/false' && reset0.mode === 'fixed' && reset0.inFab && reset0.belowHist, tag + '鏡頭按鈕在行動按鈕組資產/歷程下面、預設固定鏡頭', reset0);
  await P.do('press("map-follow")'); await sleep(600);
  ok(await P.ev('(function(){var m=Richman.debug().map;return m.mode==="follow"&&m.scale===2})()'), tag + '跟隨目標拉近約一倍（2 倍）置中輪到的人');
  await P.shot('cardfx-0-follow');
  await P.do('press("map-fixed")'); await sleep(600);
  ok(await P.ev('(function(){var m=Richman.debug().map;return m.mode==="fixed"&&m.scale===1&&m.tx===0&&m.ty===0})()'), tag + '固定鏡頭回全圖不動');
  await P.do('press("map-follow")'); await sleep(600);
  await P.do('press("cards")'); await sleep(300);
  await P.do('press("card","demolish")'); await sleep(300);
  var pickUi = await P.ev('(function(){var bar=document.querySelector(".rm-pickbar"),ctl=document.querySelector(".rm-mapctl"),cancel=bar?bar.querySelector("button"):null,r=cancel?cancel.getBoundingClientRect():null;return {bar:!!bar,cancel:!!cancel,ctlVis:ctl?getComputedStyle(ctl).visibility:null,top:cancel?document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)===cancel:false}})()');
  ok(pickUi.bar && pickUi.cancel && pickUi.top, tag + '選目標時上方取消點得到不被擋', pickUi);
  await P.shot('cardfx-0-pick-cancel');
  await P.ev('document.querySelector("[data-pick-tile=\"' + target + '\"]").click()');
  var vis = '(function(){var f=document.querySelector(".rm-fabgroup"),c=document.querySelector(".rm-mapctl");return {fab:f?getComputedStyle(f).visibility:null,ctl:c?getComputedStyle(c).visibility:null}})()';
  var big = await until(async function () { return await P.ev('(function(){var e=document.querySelector(".rm-cardfx-big");return e?{text:e.innerText,evcard:!!document.querySelector(".rm-evcard"),fx:Richman.debug().cardFx&&Richman.debug().cardFx.phase}:null})()'); }, 8000);
  ok(big && /拆屋卡/.test(big.text) && !big.evcard && big.fx === 'big', tag + '中央大卡一次、不重複跳事件卡', big);
  var visBig = await P.ev(vis);
  ok(visBig.fab === 'hidden' && visBig.ctl === 'hidden', tag + '大卡期間中間按鈕組＋鏡頭按鈕隱藏', visBig);
  await P.shot('cardfx-1-big');
  var eff = await until(async function () { return await P.ev('(function(){var S=Richman.debug();var e=document.querySelector(".rm-cardfx-tile");return S.cardFx&&S.cardFx.phase==="effect"&&e?{scale:S.map.scale,cls:e.className,text:e.innerText}:null})()'); }, 15000);
  ok(eff && eff.scale > 1.8 && /demolish/.test(eff.cls), tag + '鏡頭拉近目標格＋格上拆房動畫', eff);
  var visEff = await P.ev(vis);
  ok(visEff.fab === 'hidden' && visEff.ctl === 'hidden', tag + '拉近格上動畫期間按鈕不擋畫面', visEff);
  await P.shot('cardfx-2-zoom-demolish');
  var back = await until(async function () { return await P.ev('(function(){var S=Richman.debug();return !S.cardFx&&S.map.mode==="follow"&&S.map.scale===2?{scale:S.map.scale}:null})()'); }, 15000);
  ok(!!back, tag + '特效完回到跟隨目標（2 倍置中輪到的人）', back);
  var visBack = await P.ev(vis);
  ok(visBack.fab === 'visible' && visBack.ctl === 'visible', tag + '特效完按鈕恢復', visBack);
  await P.shot('cardfx-3-back');
  /* 拖歪後一鍵回正 */
  await P.ev('(function(){var S=Richman.debug();S.map.scale=2.4;S.map.tx=-160;S.map.ty=-220;N=RichmanNet.state;N.onChange()})()');
  await sleep(400); await P.do('press("map-fixed")'); await sleep(500);
  ok(await P.ev('(function(){var m=Richman.debug().map;return m.mode==="fixed"&&m.scale===1&&m.tx===0&&m.ty===0})()'), tag + '拖歪縮放後固定鏡頭一鍵回全圖');
  /* 無指定目標：均富大卡後點一下跳過 */
  await until(async function () { return !(await P.i()).anim; }, 15000);
  await P.do('press("cards")'); await sleep(300);
  await P.do('press("card","equalize")'); await sleep(300);
  await P.do('press("card-confirm")');
  var big2 = await until(async function () { return await P.ev('!!document.querySelector(".rm-cardfx-big")'); }, 8000);
  ok(big2, tag + '均富卡中央大卡');
  var visBig2 = await P.ev(vis);
  ok(visBig2.fab === 'hidden' && visBig2.ctl === 'hidden', tag + '無指定目標卡大卡期間按鈕同樣隱藏', visBig2);
  await P.ev('document.querySelector(".rm-cardfx-big").click()');
  var skipped = await until(async function () { return await P.ev('!Richman.debug().cardFx'); }, 5000);
  ok(skipped, tag + '點畫面跳過特效');
  /* 飛彈打人：爆炸後救護車載走、棋子到中央醫院（不留在原地） */
  await until(async function () { return !(await P.i()).anim; }, 15000);
  var mtarget = await P.ev('(function(){var N=RichmanNet.state,g=N.g;clearTimeout(N.stepTimer);' +
    'var S=Richman.debug();S.anim=null;S.police=null;S.ambulance=null;S.diceShown=null;S.evCard=null;S.cardFx=null;S.animQueue=[];S.animTimers.forEach(clearTimeout);S.sheet="";S.pick=null;' +
    'g.turn=N.me;g.turnIdx=g.order.indexOf(N.me);g.phase="roll";g.pending=null;' +
    'var lands=g.tiles.map(function(t,i){return t.type==="land"?i:-1}).filter(function(i){return i>=0});' +
    'g.players[1-N.me].pos=lands[1];g.players[1-N.me].hospital=0;g.players[1-N.me].jail=0;g.players[N.me].cards=["missile"];' +
    'N.v=RichmanEngine.view(g,N.me);N.onChange();return lands[1]})()');
  await sleep(400);
  await P.do('press("cards")'); await sleep(300);
  await P.do('press("card","missile")'); await sleep(300);
  await P.ev('document.querySelector("[data-pick-tile=\"' + mtarget + '\"]").click()');
  var amb = await until(async function () { return await P.ev('(function(){var e=document.getElementById("rm-ambulance-car");var img=e&&e.querySelector(".rm-ambulance-img");return e?{alt:img?img.alt:"",img:!!img,phase:Richman.debug().ambulance&&Richman.debug().ambulance.phase}:null})()'); }, 20000);
  ok(amb && amb.img && /救護車/.test(amb.alt), tag + '飛彈爆炸後生圖救護車開來載人', amb);
  await P.shot('cardfx-4-ambulance');
  var hosp = await until(async function () { return await P.ev('(function(){var N=RichmanNet.state;var spot=document.querySelector(".rm-hospital-spot");var tile=document.querySelector("[data-pick-tile=\"' + mtarget + '\"],[data-info=\"' + mtarget + '\"]");return spot&&!Richman.debug().ambulance?{spot:spot.innerText,hospital:N.g.players[1-N.me].hospital,pawnInTile:!!(tile&&tile.querySelector(".rm-pawn"))}:null})()'); }, 20000);
  ok(hosp && /醫院/.test(hosp.spot) && hosp.hospital === 1 && !hosp.pawnInTile, tag + '傷者棋子到中央醫院、不留在原地', hosp);
  await P.shot('cardfx-5-hospital');
  await clean([P], tag);
  await leaveGame(P);
}


var SCEN = { cardfx: cardfx, prefcount: prefcount, scrollfix: scrollfix, threefour: threefour, twoplayer: twoplayer, layout: layout, flash: flash, rounds: rounds, pickdice: pickdice, rbgod: rbgod, buybuild: buybuild, cash: cash, trap: trap, tileinfo: tileinfo, pinch: pinch, fixmove: fixmove,  solo: solo, resume: resume, saves: saves, duo: duo, spec: spec, drop: drop, heir: heir, count: count, invite: invite, hall: hall, maps: maps, shots: shots };
T.main(async function (mk) {
  var names = WHAT === 'all' ? Object.keys(SCEN) : WHAT.split(',');
  for (var n of names) {
    if (!SCEN[n]) { console.error('未知情境 ' + n); process.exit(2); }
    var t0 = total, b0 = bad, s0 = Date.now();
    console.log('■ ' + n);
    await SCEN[n](mk);
    console.log('■ ' + n + '：' + (total - t0 - (bad - b0)) + '/' + (total - t0) + ' 通過（' + Math.round((Date.now() - s0) / 1000) + 's）');
  }
  console.log(bad ? '有 ' + bad + '/' + total + ' 項失敗 ✗' : '全部通過 ✔（' + total + ' 項）');
  process.exit(bad ? 1 : 0);
}).catch(function (e) { console.error(e); process.exit(1); });
