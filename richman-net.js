/* 地產大亨 richman-net.js — 房間、輪流、電腦代打、倒數、觀戰接管（畫面在 richman.js，規則在 richman-engine.js）
   房主是裁判。卡片全公開（點玩家看得到對手卡片）；view 依收件人逐份 pack。
   整局備份 b 照送供換房主，裡面有全資訊，畫面上只顯示公開局面。
   跟電腦單人玩也走這裡（mode = solo），只是不連線，solo 的玩家就是房主。
   公開連線一條每秒最多約 10 則：房主送出去的都排隊，隔 SEND 毫秒一則，同收件人的 view 只留最新。

   座位模型：
     seats  房間裡所有真人（含觀戰者 spec:true）；who  引擎座位（真人＋電腦補到所選人數）
     人數 playerCount（2-4）＝總座位數並決定地圖大小，電腦只補到 playerCount；真人超過 playerCount 的先觀戰。
     觀戰：已開始的房間隨時進（me=-1 看公開 view、語音聊天）；接管純電腦位置
     （資產不變、換成觀戰者名字頭像身體），真人斷線代打的位置不可接管；
     接管者離開換回原電腦。破產者自動變觀戰（畫面切觀戰視角，座位還在）。
   狀態機（N.phase 房間層，g.phase 引擎層 roll/act/over）：
     room 等人／設定，g 可能留著上一局（over 回來）或 null
     playing 輪流行動；over 結算（wins 與 onOver 只在進 over 那一刻做一次，recorded 跟著備份走） */
(function () {
  'use strict';
  var E = window.RichmanEngine, BR = window.__richmanBridge;
  if (!E || !BR) return;
  var ROOM = 'catmj-richman-room', SOLO = 'catmj-richman-solo', SAVES = 'catmj-richman-saves', SAVE_MAX = 5, KEEP = 15 * 60000, SEND = 130, MAXSEATS = 16;
  var BODIES = ['suit', 'hoodie', 'dress', 'sport'];
  var N = { mode: null, rooms: {}, onChange: function () {}, onRooms: function () {}, onOver: function () {} }, out = [], outTimer = null;
  /* 斷線照顧（app.js 的 roomCare，各遊戲共用）：房主自己斷線或手機睡著時倒數先停，回來重新給這一步的時間 */
  var care = BR.roomCare(N, { sync: function () { toHost('sync', {}, 0); },
    lost: function (who) { if (N.mode === 'host' && busy()) { if (who) rest(); else { again(); return; } } N.onChange(); },
    away: function (s) { if (N.phase === 'playing') pause.away(s, '，輪到他會停下來等'); }, woke: function () { if (N.mode === 'host' && busy()) again(); } });
  /* 換房主（app.js 的 roomHeir，各遊戲共用）：這裡只管備份什麼、接手後從哪裡繼續 */
  var heir = BR.roomHeir(N, { game: 'richman', care: care, snap: snap, take: take, down: down, sync: function () { toHost('sync', {}, 0); }, leave: function () { N.onChange('leave'); }, hold: function () { return pause.box(); } });
  /* 輪到的人斷線就停住等他（app.js 的 roomPause，共用） */
  var pause = BR.roomPause(N, { text: '電腦幫他玩', due: function () { return N.due; }, go: function () { plan(true); changed(); },
    step: function () { var g = N.g; return N.phase === 'playing' && g && N.who[g.turn] ? { key: [N.round, g.ply, g.turn, g.phase, g.pending ? g.pending.kind : ''].join('/'), ids: [N.who[g.turn].id], full: N.turnSecs ? N.animMs + N.turnSecs * 1000 : 0 } : null; } });
  function off(i) { var w = N.who[i]; return !w || w.ai ? 0 : boss() ? pause.off(w.id) : +w.off || 0; } // 0 在、1 電腦幫他玩、2 斷線了等他
  /* 自己開代打（app.js 的 roomAuto，共用）：記在 seats 的 auto，跟著備份走 */
  var auto = BR.roomAuto(N, { send: function (on) { toHost('auto', { on: on }); }, can: canAuto, turned: turned });
  function canAuto() { return N.phase === 'playing' && N.me >= 0 && !(N.v && N.v.players[N.me] && N.v.players[N.me].bankrupt); }
  function turned(id) {
    if (N.g && N.phase === 'playing' && N.g.turn === playerOf(id)) { N.due = 0; plan(true); }
    changed();
  }
  function busy() { return N.phase === 'playing'; }
  function snap() {
    return { ts: Date.now(), id: myId(), token: N.token, roomName: N.roomName, seats: N.seats, who: N.who,
      playerCount: N.playerCount, rounds: N.rounds, roundsCustom: N.roundsCustom, turnSecs: N.turnSecs, level: N.level,
      round: N.round, gid: N.gid, rev: N.rev, epoch: N.epoch, wins: N.wins, g: N.g, phase: N.phase,
      startCash: N.startCash, startCashCustom: N.startCashCustom, diceCount: N.diceCount, diceCustom: N.diceCustom, priceMult: N.priceMult, godsEnabled: N.godsEnabled, bankEnabled: N.bankEnabled, shopEnabled: N.shopEnabled, aiShopEnabled: N.aiShopEnabled, startCardsEnabled: N.startCardsEnabled, startCards: N.startCards,
      recorded: N.recorded, test: N.test, animMs: N.animMs, pause: N.pause };
  }
  var KEPT = ['seats', 'who', 'playerCount', 'rounds', 'roundsCustom', 'turnSecs', 'level', 'startCash', 'startCashCustom', 'diceCount', 'diceCustom', 'priceMult', 'godsEnabled', 'bankEnabled', 'shopEnabled', 'aiShopEnabled', 'startCardsEnabled', 'startCards', 'round', 'gid', 'wins', 'g', 'phase', 'recorded', 'test', 'animMs', 'pause'];
  function take(s) {
    var l = N.due ? N.due - N.lastHost : 0;
    out = []; KEPT.forEach(function (k) { N[k] = s[k]; }); fixCfg(); N.rev = s.rev + 5; N.hostId = myId(); N.me = playerOf(myId()); auto.take(); N.sent = 0; N.adAt = 0;
    pause.carry(l); if (busy()) stepped(); else { N.due = 0; dropOff(); changed(); }
  }
  function down() { rest(); out = []; N.g = null; N.v = null; N.sent = 0; N.rev = 0; N.recorded = false; forget(ROOM); N.onChange(); knock(N.token, 0); }
  function rest() { clearTimeout(N.stepTimer); N.due = 0; }
  function again() { rest(); plan(true); changed(); }
  reset();
  function reset() {
    clearTimeout(N.stepTimer); clearInterval(N.timer); out = [];
    N.mode = null; N.phase = ''; N.token = null; N.roomName = ''; N.hostId = ''; N.seats = []; N.who = []; N.me = -1;
    N.playerCount = 4; N.rounds = E.defaultRounds(4); N.roundsCustom = false; N.turnSecs = 60; // 回合預設依人數（2人30/3人60/4人90），手動改過/不限才保留 N.level = 2; N.myBody = N.myBody || 'suit';
    N.startCash = E.defaultStartCash(4); N.startCashCustom = false; // 初始資金預設依人數，手動改過才保留
    N.diceCount = E.defaultDiceCount(4); N.diceCustom = false; // 骰子預設依人數（2人1顆、3/4人2顆），手動改過才保留
    N.priceMult = 1; N.godsEnabled = E.GODS.slice(); N.bankEnabled = false; N.shopEnabled = true; N.aiShopEnabled = true; N.startCardsEnabled = false; N.startCards = []; N.myColor = N.myColor || 'red'; // 代表色進遊戲前選、撞色引擎自動錯開；物價起始1倍、神明五位全開、銀行預設無（開房可改）
    N.round = 0; N.gid = ''; N.rev = 0; N.wins = {}; N.g = null; N.v = null; N.due = 0; N.lastHost = 0; N.joined = false; N.sent = 0; N.sentRev = -1;
    N.recorded = false; N.test = false; N.animMs = 0; N.stepSeq = 0; N.planKey = ''; N.createdAt = 0; N.aids = {}; care.reset(); heir.reset(); pause.reset(); auto.clear();
  }
  function boss() { return N.mode === 'host' || N.mode === 'solo'; }
  function fixCfg() { // 舊存檔/舊備份沒有初始資金欄位：回該人數預設
    N.playerCount = Math.max(2, Math.min(4, Math.floor(N.playerCount) || 4));
    N.startCashCustom = !!N.startCashCustom;
    N.startCash = N.startCashCustom ? E.normStartCash(N.startCash, N.playerCount) : E.defaultStartCash(N.playerCount);
    N.diceCustom = !!N.diceCustom;
    N.diceCount = N.diceCustom ? E.normDiceCount(N.diceCount, N.playerCount) : E.defaultDiceCount(N.playerCount);
    N.roundsCustom = !!N.roundsCustom;
    N.rounds = N.roundsCustom ? E.normRounds(N.rounds, N.playerCount) : E.defaultRounds(N.playerCount);
    N.priceMult = E.normPriceMult(N.priceMult); N.godsEnabled = E.normGodsEnabled(N.godsEnabled); N.bankEnabled = E.normBankEnabled(N.bankEnabled, N.playerCount); N.shopEnabled = E.normShopEnabled(N.shopEnabled); N.aiShopEnabled = E.normAiShopEnabled(N.aiShopEnabled); N.startCardsEnabled = !!N.startCardsEnabled; N.startCards = E.normStartCards(N.startCards) || [];
  }
  function myId() { return BR.state.clientId; }
  function cleanBody(b) { return BODIES.indexOf(b) >= 0 ? b : 'suit'; }
  function clean(m) {
    return { id: String(m.id || '').slice(0, 60), name: String(m.name || '').trim().slice(0, 10) || '家人',
      avatar: BR.normalizeAvatarId(m.avatar, 'handsome'), body: cleanBody(m.body), color: E.normColor(m.color) || 'red', bot: !!m.bot };
  }
  function myInfo() { return clean({ id: myId(), name: BR.state.nickname, avatar: BR.state.avatarId, body: N.myBody, color: N.myColor }); }
  function seatOf(id) { return N.seats.filter(function (s) { return s.id === id; })[0]; }
  function playerOf(id) { for (var i = 0; i < N.who.length; i++) if (N.who[i].id === id) return i; return -1; }
  function away(i) { return off(i) === 1; } // 真人走了、自己開了代打，或房主說不等了：電腦幫他玩
  function toHost(type, extra, qos) { return BR.mqttPublish(BR.topicToHost(), heir.stamp(Object.assign({ game: 'richman', type: type, id: myId() }, extra)), qos); }
  /* 房主送出的排隊送；同收件人的 view 只留最新一份（changed 節流） */
  function send(id, type, extra, qos) {
    if (N.mode !== 'host') return;
    if (type === 'view') out = out.filter(function (m) { return m.id !== id || m.type !== type; });
    out.push({ id: id, type: type, extra: extra, qos: qos, token: N.token }); if (!outTimer) pump();
  }
  function pump() {
    var m = out.shift(); if (!m) { outTimer = null; return; }
    post(m); outTimer = setTimeout(pump, SEND);
  }
  function post(m) { if (m.token === N.token) BR.mqttPublish(BR.topicGuest(m.id), heir.stamp(Object.assign({ game: 'richman', type: m.type }, typeof m.extra === 'function' ? m.extra() : m.extra)), m.qos); }
  function fullFor(id) { return { v: pack(playerOf(id)), b: snap() }; } // 畫面（依收件人遮手牌）＋整局備份

  /* ---------- 大廳的房間清單 ---------- */
  function onRoom(m) {
    if (m.type === 'richman-closed') { if (N.rooms[m.roomId] && N.rooms[m.roomId].hostId === m.hostClientId) delete N.rooms[m.roomId]; }
    else if (m.type === 'richman-room' && /^[0-9a-f]{20,80}$/.test(m.roomId))
      N.rooms[m.roomId] = { roomId: m.roomId, hostId: String(m.hostClientId || ''), name: String(m.name || '').slice(0, 16) || '地產房間',
        humans: Math.max(1, Math.min(4, Math.floor(m.humans) || 1)), specs: Math.max(0, Math.floor(m.specs) || 0),
        playing: m.status === 'playing', hostName: String(m.hostName || '').slice(0, 10), createdAt: m.createdAt || 0, ts: Date.now(),
        playerCount: Math.max(2, Math.min(4, Math.floor(m.playerCount) || 4)), rounds: E.normRounds(m.rounds, Math.max(2, Math.min(4, Math.floor(m.playerCount) || 4))), diceCount: E.normDiceCount(m.diceCount, Math.max(2, Math.min(4, Math.floor(m.playerCount) || 4))), startCash: E.normStartCash(m.startCash, Math.max(2, Math.min(4, Math.floor(m.playerCount) || 4))), priceMult: E.normPriceMult(m.priceMult), godsEnabled: E.normGodsEnabled(m.godsEnabled), bankEnabled: E.normBankEnabled(m.bankEnabled, Math.max(2, Math.min(4, Math.floor(m.playerCount) || 4))), shopEnabled: E.normShopEnabled(m.shopEnabled), aiShopEnabled: E.normAiShopEnabled(m.aiShopEnabled), startCardsEnabled: !!m.startCardsEnabled, startCards: E.normStartCards(m.startCards) || [] };
    N.onRooms();
  }
  function rooms() {
    var now = Date.now();
    Object.keys(N.rooms).forEach(function (k) { if (now - N.rooms[k].ts > 12000) delete N.rooms[k]; });
    return Object.keys(N.rooms).map(function (k) { return N.rooms[k]; }).sort(function (a, b) { return a.playing - b.playing || (a.name < b.name ? -1 : 1); });
  }
  function publishAd() {
    var now = Date.now(); if (N.mode !== 'host' || now - (N.adAt || 0) < 1500) return; N.adAt = now;
    BR.mqttPublish(BR.topicHallRooms(), { type: 'richman-room', roomId: N.token, hostClientId: myId(), name: N.roomName,
      humans: N.seats.filter(function (s) { return s.on && !s.spec; }).length,
      specs: N.seats.filter(function (s) { return s.on && s.spec; }).length,
      status: N.phase === 'playing' ? 'playing' : 'waiting',
      hostName: (N.seats[0] && N.seats[0].name) || '', createdAt: N.createdAt || (N.createdAt = Date.now()),
      playerCount: N.playerCount, rounds: N.rounds, diceCount: N.diceCount, startCash: N.startCash, priceMult: N.priceMult, godsEnabled: N.godsEnabled, bankEnabled: N.bankEnabled, shopEnabled: N.shopEnabled, aiShopEnabled: N.aiShopEnabled, startCardsEnabled: N.startCardsEnabled, startCards: N.startCards }, 0);
  }

  /* ---------- 進出 ---------- */
  function enter(mode, token, name) {
    var body = N.myBody, col = N.myColor; reset(); N.myBody = body; N.myColor = col; N.adAt = 0; N.mode = mode; N.token = token; N.roomName = name; N.phase = 'room';
    N.timer = setInterval(beat, 2000); if (mode !== 'solo') { BR.enterRoom(token, name); care.enter(); heir.enter(); }
  }
  function applyCfg(o) {
    if (!o) return;
    if (o.playerCount) {
      N.playerCount = Math.max(2, Math.min(4, Math.floor(o.playerCount) || 4));
      if (!N.startCashCustom && o.startCash === undefined) N.startCash = E.defaultStartCash(N.playerCount); // 沒手動改過：預設跟人數變
      if (!N.diceCustom && o.diceCount === undefined) N.diceCount = E.defaultDiceCount(N.playerCount); // 骰子同理
      if (!N.roundsCustom && o.rounds === undefined) N.rounds = E.defaultRounds(N.playerCount); // 回合同理
      N.bankEnabled = E.normBankEnabled(N.bankEnabled, N.playerCount); // 切到2人銀行自動關
    }
    if (o.diceCount !== undefined) { N.diceCount = E.normDiceCount(o.diceCount, N.playerCount); N.diceCustom = o.diceCustom !== undefined ? !!o.diceCustom : true; }
    else if (o.diceCustom !== undefined) { N.diceCustom = !!o.diceCustom; if (!N.diceCustom) N.diceCount = E.defaultDiceCount(N.playerCount); }
    if (o.startCash !== undefined) { // 空值回預設並取消手動；有值夾範圍並記為手動（切人數保留）
      if (o.startCash === '' || o.startCash === null) { N.startCashCustom = false; N.startCash = E.defaultStartCash(N.playerCount); }
      else { N.startCash = E.normStartCash(o.startCash, N.playerCount); N.startCashCustom = o.startCashCustom !== undefined ? !!o.startCashCustom : true; }
    } else if (o.startCashCustom !== undefined) N.startCashCustom = !!o.startCashCustom;
    if (o.rounds !== undefined) { // 空值回預設並取消手動；0＝不限回合；有值夾 5–300 並記為手動（切人數保留）
      if (o.rounds === '' || o.rounds === null) { N.roundsCustom = false; N.rounds = E.defaultRounds(N.playerCount); }
      else { N.rounds = E.normRounds(o.rounds, N.playerCount); N.roundsCustom = o.roundsCustom !== undefined ? !!o.roundsCustom : true; }
    } else if (o.roundsCustom !== undefined) { N.roundsCustom = !!o.roundsCustom; if (!N.roundsCustom) N.rounds = E.defaultRounds(N.playerCount); }
    if (o.priceMult !== undefined) N.priceMult = E.normPriceMult(o.priceMult);
    if (o.godsEnabled !== undefined) N.godsEnabled = E.normGodsEnabled(o.godsEnabled);
    if (o.bankEnabled !== undefined) N.bankEnabled = E.normBankEnabled(o.bankEnabled === true || o.bankEnabled === 1 || o.bankEnabled === '1', N.playerCount);
    if (o.shopEnabled !== undefined) N.shopEnabled = E.normShopEnabled(o.shopEnabled === true || o.shopEnabled === 1 || o.shopEnabled === '1' ? true : o.shopEnabled === false || o.shopEnabled === 0 || o.shopEnabled === '0' ? false : o.shopEnabled);
    if (o.aiShopEnabled !== undefined) N.aiShopEnabled = E.normAiShopEnabled(o.aiShopEnabled === true || o.aiShopEnabled === 1 || o.aiShopEnabled === '1' ? true : o.aiShopEnabled === false || o.aiShopEnabled === 0 || o.aiShopEnabled === '0' ? false : o.aiShopEnabled);
    if (o.startCardsEnabled !== undefined) N.startCardsEnabled = o.startCardsEnabled === true || o.startCardsEnabled === 1 || o.startCardsEnabled === '1';
    if (o.startCards !== undefined) N.startCards = E.normStartCards(o.startCards) || [];
    if (o.turnSecs !== undefined) N.turnSecs = [0, 30, 60].indexOf(Number(o.turnSecs)) >= 0 ? Number(o.turnSecs) : 60;
    if (o.level) N.level = E.normLevel(o.level);
    if (o.body) N.myBody = cleanBody(o.body);
    if (o.color) N.myColor = E.normColor(o.color) || N.myColor;
    if (o.test !== undefined) N.test = !!o.test;
  }
  function create(opts) {
    var me = myInfo(); var b = BR.newRoom(me.name); enter('host', b.token, b.name); applyCfg(opts); me = myInfo();
    N.hostId = me.id; N.seats = [Object.assign(me, { on: true, seen: 0, spec: false })]; N.joined = true; b.fill(N); changed();
  }
  function solo(opts) {
    enter('solo', null, ''); applyCfg(opts);
    var me = myInfo(); N.hostId = me.id; N.seats = [Object.assign(me, { on: true, seen: 0, spec: false })]; N.joined = true;
    return start();
  }
  function join(room) { // 已開始的房間進去就是觀戰（房主 join 處理時標 spec）
    enter('guest', room.roomId, room.name); N.hostId = room.hostId; N.lastHost = Date.now(); N.onChange(); knock(room.roomId, 0);
  }
  function knock(token, n) {
    if (N.token !== token || N.joined || n > 6) return;
    toHost('join', myInfo()); setTimeout(function () { knock(token, n + 1); }, 600);
  }
  function sayClosed() { out = []; post({ id: 'all', type: 'closed', token: N.token }); BR.mqttPublish(BR.topicHallRooms(), { type: 'richman-closed', roomId: N.token, hostClientId: myId() }, 1); }
  function leave(keep) {
    var m = N.mode; if (!m) return;
    if (m === 'host') { if (!heir.give()) sayClosed(); out = []; forget(ROOM); } else if (m === 'guest') toHost('bye'); else if (!keep) forget(SOLO);
    reset(); if (m !== 'solo') BR.leaveRoom();
  }
  /* 網頁關掉重開：盤面記在自己手機（連線 15 分鐘內、單人不限時） */
  function forget(k) { try { localStorage.removeItem(k); } catch (e) {} }
  function save() {
    try { localStorage.setItem(N.mode === 'solo' ? SOLO : ROOM, JSON.stringify(snap())); } catch (e) {}
  }
  function saved(isSolo) {
    try {
      var s = JSON.parse(localStorage.getItem(isSolo ? SOLO : ROOM)), g = s && s.g;
      return s && s.id === myId() && Array.isArray(s.who) && Array.isArray(s.seats) && goodGame(g, s.who.length) &&
        s.phase === 'playing' && (isSolo || Date.now() - s.ts < KEEP) ? s : null;
    } catch (e) { return null; }
  }
  function resume(isSolo) {
    var s = saved(isSolo); if (!s) return false;
    return restoreSnap(s, isSolo);
  }
  function restoreSnap(s, isSolo) {
    var body = N.myBody, col2 = N.myColor; enter(isSolo ? 'solo' : 'host', s.token, s.roomName); N.myBody = body; N.myColor = col2;
    N.hostId = myId(); N.joined = true; N.epoch = s.epoch || 0;
    KEPT.forEach(function (k) { N[k] = s[k]; }); fixCfg();
    N.rev = s.rev + 5; N.me = playerOf(myId());
    N.seats.forEach(function (x) { var me = x.id === myId(); x.seen = me ? Date.now() : 0; x.on = me; if (me) x.auto = false; }); // 回來就是自己玩；別人等 care 確認
    stepped(); if (!isSolo) BR.syncVoiceScope(); return true;
  }
  /* ---------- 存檔／讀檔（單人跟電腦玩，最多 5 格，存這台手機） ----------
     連線局不存：整局狀態在房主裁判手上、還有換房主/斷線代打，存下來讀回去會跟其他真人脫節；
     連線中斷照舊用「回到剛剛的連線房間」15 分鐘續玩。單人自動續玩（SOLO）照舊，5 格是手動存的。 */
  function validSnap(s) {
    return !!s && s.id === myId() && Array.isArray(s.who) && Array.isArray(s.seats) &&
      goodGame(s.g, s.who.length) && s.phase === 'playing' && s.g.phase !== 'over';
  }
  function readSlots() {
    var a = null; try { a = JSON.parse(localStorage.getItem(SAVES)); } catch (e) {}
    if (!Array.isArray(a)) a = [];
    var out = [];
    for (var i = 0; i < SAVE_MAX; i++) out.push(validSnap(a[i] && a[i].snap) ? a[i] : null);
    return out;
  }
  function writeSlots(a) {
    try { localStorage.setItem(SAVES, JSON.stringify(a)); return true; } catch (e) { return false; }
  }
  function slotSummary(entry, i) {
    if (!entry) return null;
    var s = entry.snap, g = s.g, seat = -1;
    s.who.forEach(function (w, k) { if (w.id === s.id) seat = k; });
    var me = seat >= 0 ? g.players[seat] : null;
    return { slot: i, savedAt: entry.savedAt || s.ts || 0, playerCount: s.playerCount || s.who.length,
      round: g.round, rounds: g.rounds, priceIndex: E.priceIndexPct(g), priceMult: s.priceMult,
      cash: me ? me.cash : 0, total: seat >= 0 ? E.totalOf(g, seat) : 0, color: me ? me.color : '',
      names: s.who.map(function (w) { return w.name; }), turnName: s.who[g.turn] ? s.who[g.turn].name : '' };
  }
  function saveSlots() { return readSlots().map(slotSummary); }
  function canSave() { return N.mode === 'solo' && N.phase === 'playing' && !!N.g && N.g.phase !== 'over'; }
  function saveSlot(i, overwrite) {
    i = Math.floor(i);
    if (!(i >= 0 && i < SAVE_MAX)) return { ok: false, error: 'badSlot' };
    if (N.mode !== 'solo') return { ok: false, error: 'online' }; // 連線局不存（見上）
    if (!canSave()) return { ok: false, error: 'notPlaying' };
    var a = readSlots();
    if (a[i] && !overwrite) return { ok: false, error: 'exists' };
    var snapCopy = JSON.parse(JSON.stringify(snap())); // 完整狀態：玩家/土地/卡片/神明/回合/設定/代表色全在 snap+g 裡
    a[i] = { savedAt: Date.now(), snap: snapCopy };
    if (!writeSlots(a)) return { ok: false, error: 'storage' };
    return { ok: true, summary: slotSummary(a[i], i) };
  }
  function loadSlot(i) {
    i = Math.floor(i);
    if (!(i >= 0 && i < SAVE_MAX)) return { ok: false, error: 'badSlot' };
    if (N.mode === 'host' || N.mode === 'guest') return { ok: false, error: 'online' }; // 連線中不讀檔，避免把整桌丟下
    var entry = readSlots()[i];
    if (!entry) return { ok: false, error: 'empty' };
    var s = JSON.parse(JSON.stringify(entry.snap)); // 讀檔不動存檔本身，之後玩的進度只進自動續玩
    if (!restoreSnap(s, true)) return { ok: false, error: 'bad' };
    return { ok: true, summary: slotSummary(entry, i) };
  }
  function deleteSlot(i) {
    i = Math.floor(i);
    if (!(i >= 0 && i < SAVE_MAX)) return { ok: false, error: 'badSlot' };
    var a = readSlots();
    if (!a[i]) return { ok: false, error: 'empty' };
    a[i] = null;
    if (!writeSlots(a)) return { ok: false, error: 'storage' };
    return { ok: true };
  }
  function updateMe() { if (N.mode === 'guest') toHost('join', myInfo()); else if (boss()) { rename(myInfo()); changed(); } }
  function rename(info) {
    var s = seatOf(info.id);
    if (s) { var keepColor = N.phase === 'playing' || N.phase === 'over' ? s.color : null; Object.assign(s, info); if (keepColor) s.color = keepColor; }
    N.who.forEach(function (w) { if (w.id === info.id) Object.assign(w, { name: info.name, avatar: info.avatar, body: info.body }); });
    if (N.g) N.who.forEach(function (w, i) { if (w.id === info.id) { N.g.players[i].name = info.name; N.g.players[i].avatar = info.avatar; } });
  }
  function setColor(color) { // 選代表色（全人數）：等待房間可改，別人選過的 UI 先擋、引擎開局再錯開保底
    N.myColor = E.normColor(color) || N.myColor;
    if (N.mode === 'guest') toHost('color', { color: N.myColor });
    else if (boss()) { rename(myInfo()); changed(); }
  }
  function setBody(body) {
    N.myBody = cleanBody(body);
    if (N.mode === 'guest') toHost('body', { body: N.myBody });
    else if (boss()) { rename(myInfo()); changed(); }
  }

  /* 每 2 秒：報平安、補漏、看誰斷線 */
  function beat() {
    var now = Date.now(); care.beat(now);
    if (N.mode === 'guest') {
      toHost(N.joined ? 'ping' : 'join', N.joined ? {} : myInfo(), 0);
      if (care.guest(now) && N.phase !== 'playing' && !heir.can()) { BR.toast('房主離線了，回到大廳'); N.onChange('closed'); }
    } else if (N.mode === 'host') {
      publishAd(); var n = care.host(now); if (n < 0) return;
      if (N.phase !== 'playing' && N.seats.some(function (s) { return !s.on; })) { dropOff(); n++; }
      if (n) { plan(); changed(); } else if (N.seats.length > 1 && !out.length) send('all', 'beat', { rev: N.rev }, 0);
    }
  }
  function dropOff() { N.seats = N.seats.filter(function (s) { return s.on; }); }

  /* ---------- 房主 ---------- */
  function left() { return N.due ? Math.max(0, N.due - Date.now()) : 0; }
  function pack(me) {
    var v = null;
    if (N.g && N.phase !== 'room') { v = E.view(N.g, me); if (v.log.length > 600) v.log = v.log.slice(-600); } // 歷程記錄（選單）要看得到電腦做了什麼
    return { rev: N.rev, phase: N.phase, round: N.round, gid: N.gid, name: N.roomName, host: N.hostId, stop: pause.held(), wins: N.wins,
      playerCount: N.playerCount, rounds: N.rounds, roundsCustom: N.roundsCustom, turnSecs: N.turnSecs, level: N.level, startCash: N.startCash, diceCount: N.diceCount, priceMult: N.priceMult, godsEnabled: N.godsEnabled, bankEnabled: N.bankEnabled, shopEnabled: N.shopEnabled, aiShopEnabled: N.aiShopEnabled, startCardsEnabled: N.startCardsEnabled, startCards: N.startCards, ms: left(), animMs: N.animMs,
      who: N.who.map(function (w, i) { return { id: w.id, name: w.name, avatar: w.avatar, body: w.body, color: (N.g && N.g.players[i] && N.g.players[i].color) || w.color || '', ai: w.ai ? 1 : 0, bot: w.bot ? 1 : 0, takeover: w.takeover ? 1 : 0, off: off(i) }; }),
      seats: N.seats.map(function (s) { return { id: s.id, name: s.name, avatar: s.avatar, body: s.body, color: s.color || '', on: s.on, auto: s.auto ? 1 : 0, spec: s.spec ? 1 : 0 }; }),
      specs: N.seats.filter(function (s) { return s.spec; }).map(function (s) { return { id: s.id, name: s.name, avatar: s.avatar, body: s.body, color: s.color || '', on: s.on }; }),
      g: v };
  }
  function changed() {
    if (!boss()) return;
    N.rev++; N.v = N.g && N.phase !== 'room' ? pack(N.me).g : null;
    if (N.mode === 'host') N.seats.forEach(function (s) { if (s.on && s.id !== myId()) send(s.id, 'view', (function (id) { return function () { return fullFor(id); }; })(s.id)); });
    save(); publishAd(); N.onChange();
  }
  function setRoom(o) {
    if (!boss()) return;
    if (o && o.body) { setBody(o.body); if (Object.keys(o).length === 1) return; }
    if (N.phase === 'playing') return;
    applyCfg(o); changed();
  }
  function start() {
    if (!boss() || N.phase === 'playing') return false;
    dropOff();
    var humans = N.seats.filter(function (s) { return s.on && !s.spec; });
    if (!humans.length) { changed(); return false; }
    humans.slice(N.playerCount).forEach(function (s) { s.spec = true; }); // 超過人數的先觀戰
    humans = humans.slice(0, N.playerCount);
    var names = humans.map(function (s) { return s.name; }), entries = humans.map(function (s) {
      return { id: s.id, name: s.name, avatar: s.avatar, body: s.body, color: s.color, ai: 0, bot: !!s.bot };
    });
    /* 總座位＝playerCount：補電腦到所選人數給引擎（2 人＝1 真人＋1 電腦） */
    E.AI_IDENTITIES.forEach(function (idn) {
      if (entries.length >= N.playerCount || names.indexOf(idn.name) >= 0) return;
      entries.push({ id: 'ai-' + entries.length, name: idn.name, avatar: BR.normalizeAvatarId(idn.avatar, 'handsome'), body: BODIES[entries.length % BODIES.length], color: E.PLAYER_COLORS[entries.length % E.PLAYER_COLORS.length].id, ai: N.level });
      names.push(idn.name);
    });
    while (entries.length < N.playerCount)
      entries.push({ id: 'ai-' + entries.length, name: '電腦' + entries.length, avatar: 'handsome', body: 'suit', ai: N.level });
    N.g = E.newGame({ players: entries, rounds: N.rounds, turnSecs: N.turnSecs, aiLevel: N.level, startCash: N.startCash, diceCount: N.diceCount, priceMult: N.priceMult, godsEnabled: N.godsEnabled, bankEnabled: N.bankEnabled, shopEnabled: N.shopEnabled, aiShopEnabled: N.aiShopEnabled, startCardsEnabled: N.startCardsEnabled, startCards: N.startCardsEnabled ? N.startCards : undefined });
    N.who = N.g.players.map(function (p, i) {
      var e = entries[i];
      return { id: e ? e.id : 'ai-' + i, name: p.name, avatar: p.avatar, body: e ? e.body : BODIES[i % BODIES.length], color: p.color, ai: p.ai || 0, bot: !!p.bot };
    });
    N.me = playerOf(myId()); N.round++; N.gid = Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e9).toString(36);
    N.phase = 'playing'; N.recorded = false; N.animMs = 0; N.aids = {};
    pause.start(); N.seats.forEach(function (s) { s.auto = false; }); // 新的一局都從自己玩開始
    if (/[?&](demo|test)=/.test(location.search)) N.test = true; // 測試模式不存排行榜
    stepped(N.g.log.slice()); BR.syncVoiceScope(); return true;
  }
  function stop() { // 房主先結束這局（不記戰績），回等待房間
    if (!boss() || (N.phase !== 'playing' && N.phase !== 'over')) return;
    clearTimeout(N.stepTimer); N.g = null; N.v = null; N.phase = 'room'; N.due = 0; N.recorded = false; N.who = []; N.me = -1;
    var n = 0; N.seats.forEach(function (s) { s.spec = !(s.on && n < N.playerCount); if (!s.spec) n++; });
    forget(N.mode === 'solo' ? SOLO : ROOM); changed();
  }
  /* 一步的動畫時間：擲骰揭曉＋逐格跳＋大字提示，客人畫面不跳步、倒數含動畫 */
  function animOf(events) {
    // 與 richman.js 事件佇列同節奏（加速版）：骰子 750 + 逐格 280/格 + 事件卡約 1200/張
    if (!events || !events.length) return 0;
    var ms = 0, cards = 0;
    for (var i = 0; i < events.length; i++) { var ev = events[i];
      if (ev.type === 'cardUse') { // 卡片特效一次版：大卡1.9秒＋拉近格上動畫1.25秒＋回原圖；陷害另加警車、遙控接擲骰移動
        ms += ev.card === 'dice' ? 1900 : ev.card === 'trap' ? 1900 + 2500 + 380 : 1900 + 1250 + 380;
        var nx = events[i + 1];
        if (nx && ['roadblock', 'turtle', 'stay', 'demolish', 'deed', 'seal', 'equalize', 'steal', 'pardon', 'missile', 'god', 'godLeave', 'jail'].indexOf(nx.type) >= 0) i++; // 效果事件併入特效，不另計
      }
      else if (ev.type === 'rentFree' && ev.reason === 'freeCard') ms += 1900 + 1250 + 380;
      else if (ev.type === 'dice') ms += 750;
      else if (ev.type === 'move') ms += 160 + (ev.path ? ev.path.length : 0) * 280;
      else if (ev.type === 'start' && ev.positions) ms += 4600; // 開局亂跑動畫2.6秒＋站位公告卡，AI/倒數等播完（全人數）
      else if (['gain', 'pay', 'turn', 'start', 'extraRollStart', 'bankPass', 'land'].indexOf(ev.type) < 0) cards++;
    }
    ms += cards * 1200;
    return Math.min(20000, Math.max(700, ms));
  }
  function finish() { // 進 over 那一刻：wins＋戰績只做這一次（recorded 跟著備份走）
    if (N.recorded) { N.due = 0; changed(); return; }
    N.recorded = true; clearTimeout(N.stepTimer); N.due = 0;
    var w = N.who[N.g.winner]; if (w) N.wins[w.id] = (N.wins[w.id] || 0) + 1;
    changed(); if (N.mode === 'solo') forget(SOLO);
    if (!N.test) N.onOver(E.record(N.g, N.who, Date.now())); // 只有房主存、測試模式不存
  }
  /* 每動一步之後：算倒數、送出去、排下一步 */
  function stepped(events) {
    if (!N.g) return;
    N.stepSeq++; N.animMs = animOf(events);
    if (N.g.log.length > 1600) N.g.log.splice(0, N.g.log.length - 1400); // 歷程記錄保留，存檔一起存
    if (N.g.phase === 'over') { N.phase = 'over'; finish(); return; }
    N.due = 0; plan(true); changed();
  }
  function plan(fresh) {
    clearTimeout(N.stepTimer); if (!boss() || !N.g || N.lost || !busy()) return;
    var g = N.g, seq = N.stepSeq, p = g.turn, key, delay, run, grace = 0;
    if (N.who[p] && (N.who[p].ai || away(p))) {
      key = 'ai:' + g.ply + ':' + p + ':' + g.phase + ':' + (g.pending ? g.pending.kind : '');
      delay = N.animMs + 350 + Math.random() * 250; // 電腦思考停頓縮短（原1000~1700），動畫播完稍停就動
      run = function () { aiTurn(p); };
    } else if (pause.stuck(fresh ? 0 : N.due)) { N.due = 0; N.planKey = 'wait:' + g.ply + ':' + p; return; // 輪到的人斷線：停住等他（不限時也一樣）
    } else if (N.mode === 'solo' || !N.turnSecs) { pause.pick(); N.due = 0; N.planKey = 'human:' + g.ply + ':' + p; return; } // 自己慢慢想／不限時
    else {
      key = 'human:' + g.ply + ':' + p + ':' + g.phase + ':' + (g.pending ? g.pending.kind : '');
      grace = 600; if (key !== N.planKey) fresh = true; pause.clock(fresh, N.animMs + N.turnSecs * 1000); N.planKey = key; fresh = false; delay = 0; // 倒數含動畫時間，客人畫面才對得上
      run = function () {
        if (pause.expire()) { N.stepTimer = setTimeout(function () { if (N.g === g && N.stepSeq === seq) { plan(); changed(); } }, 1000); return; }
        var r = E.auto(g, p); var res = E.apply(g, p, r); stepped(res && res.events); }; // 超時 auto 代打該步
    }
    if (fresh || key !== N.planKey || !N.due) N.due = Date.now() + delay;
    N.planKey = key;
    N.stepTimer = setTimeout(function () { if (N.g === g && N.stepSeq === seq && busy() && !care.wait()) run(); }, left() + grace);
  }
  function aiTurn(p) {
    var g = N.g, res = null;
    try { res = E.apply(g, p, E.think(g, p, N.who[p].ai || N.level)); } catch (e) {}
    if (!res || !res.ok) { try { res = E.apply(g, p, E.auto(g, p)); } catch (e) {} }
    if (!res || !res.ok) { // 保底：結束／放棄／擲骰總有一個合法
      var tries = [{ type: 'decline' }, { type: 'end' }, { type: 'roll' }];
      for (var i = 0; i < tries.length && (!res || !res.ok); i++) res = E.apply(g, p, tries[i]);
    }
    stepped(res && res.events);
  }
  function hostDo(id, action, m) {
    var i = playerOf(id);
    if (N.phase !== 'playing' || !N.g || i < 0 || (m && m.r !== undefined && m.r !== N.round)) return false;
    if (m && m.aid) { // 同一步重送（連線重試）只做一次
      var seen = N.aids[id] = N.aids[id] || [];
      if (seen.indexOf(m.aid) >= 0) return true;
      seen.push(m.aid); if (seen.length > 60) seen.splice(0, seen.length - 60);
    }
    var res = E.apply(N.g, i, action); // 房主驗證：不是你的回合／不合法，引擎直接拒絕不改狀態
    if (!res.ok) return false;
    stepped(res.events); return true;
  }
  /* 接管純電腦位置：資產不變，換成觀戰者名字頭像身體；真人斷線代打位置不可接管 */
  function canTakeover(seat) {
    var g = N.g || N.v; // 客人端只有 view，破產狀態照 view 查
    return N.phase === 'playing' && g && seat >= 0 && seat < N.who.length && N.who[seat] && !!N.who[seat].ai && !g.players[seat].bankrupt;
  }
  function hostTakeover(id, seat) {
    var s = seatOf(id);
    if (!s || !s.spec || playerOf(id) >= 0 || !canTakeover(seat)) return false;
    var w = N.who[seat];
    w.orig = { id: w.id, name: w.name, avatar: w.avatar, body: w.body, ai: w.ai };
    w.id = s.id; w.name = s.name; w.avatar = s.avatar; w.body = s.body; w.ai = 0; w.takeover = 1; w.bot = !!s.bot;
    s.spec = false; s.auto = false;
    N.g.players[seat].name = s.name; N.g.players[seat].avatar = s.avatar; N.g.players[seat].ai = 0; N.g.players[seat].bot = !!s.bot;
    if (id === myId()) N.me = seat;
    BR.toast(s.name + ' 接管了 ' + w.orig.name + ' 的位置');
    N.due = 0; plan(true); changed(); return true;
  }
  function hostUntakeover(id) { // 接管者離開：換回原電腦，資產不變
    var seat = playerOf(id), w = N.who[seat];
    if (seat < 0 || !w || !w.takeover || !w.orig) return false;
    w.id = w.orig.id; w.name = w.orig.name; w.avatar = w.orig.avatar; w.body = w.orig.body; w.ai = w.orig.ai;
    delete w.takeover; delete w.orig; w.bot = false;
    N.g.players[seat].name = w.name; N.g.players[seat].avatar = w.avatar; N.g.players[seat].ai = w.ai; N.g.players[seat].bot = false;
    if (id === myId()) N.me = -1;
    N.due = 0; plan(true); return true;
  }
  function hostMessage(m) {
    if (heir.hostHear(m)) return;
    var id = String(m.id || ''), s = seatOf(id), came = false; if (!id || id === myId()) return;
    if (m.type === 'join') {
      var info = clean(m);
      if (s) { came = pause.heard(s, true); rename(info); s.on = true; s.seen = Date.now(); if (playerOf(id) >= 0) s.spec = false; }
      else {
        if (N.seats.length >= MAXSEATS) { send(id, 'full'); return; }
        var players = N.seats.filter(function (x) { return !x.spec; }).length;
        s = Object.assign(info, { on: true, seen: Date.now(), spec: N.phase === 'playing' || N.phase === 'over' || players >= N.playerCount });
        N.seats.push(s);
        BR.toast(info.name + ' 進來了' + (s.spec && N.phase === 'playing' ? '，先觀戰' : '')); BR.sfx('chat');
      }
      if (came) plan(); changed(); return;
    }
    if (!s) { if (m.type === 'ping' || m.type === 'sync') send(id, 'again', {}, 0); return; }
    came = m.type !== 'bye' && pause.heard(s); var was = s.on; s.seen = Date.now(); s.on = true;
    if (m.type === 'bye') {
      var wasPlayer = playerOf(id) >= 0;
      if (hostUntakeover(id)) { s.spec = true; }
      N.seats = N.seats.filter(function (x) { return x !== s; });
      BR.toast(s.name + ' 離開了' + (N.phase === 'playing' && wasPlayer ? '，電腦代打' : ''));
      if (N.phase !== 'playing') dropOff();
      plan(); changed(); return;
    }
    if (came) { plan(); changed(); } else if (!was) changed();
    if (m.type === 'auto') { if (!auto.hear(s, m.on)) send(id, 'view', function () { return fullFor(id); }); return; }
    if (m.type === 'body') { s.body = cleanBody(m.body); rename(clean(s)); changed(); return; }
    if (m.type === 'color') { if (N.phase !== 'playing' && N.phase !== 'over') { s.color = E.normColor(m.color) || s.color; changed(); } return; }
    if (m.type === 'takeover') { if (!hostTakeover(id, Math.floor(m.seat))) send(id, 'view', function () { return fullFor(id); }); return; }
    if (m.type === 'sync') send(id, 'view', function () { return fullFor(id); });
    else if (m.type === 'act') { if (!hostDo(id, m.action, m)) send(id, 'view', function () { return fullFor(id); }); }
    else if (m.type !== 'ping') send(id, 'view', function () { return fullFor(id); });
  }

  /* ---------- 客人 ---------- */
  function guestMessage(m) {
    if (heir.hear(m)) return;
    if (m.type === 'closed') { BR.toast('房主關閉房間了'); N.onChange('closed'); return; }
    if (m.type === 'full') { BR.toast('房間滿了'); N.onChange('closed'); return; }
    var was = care.heard();
    if (m.type === 'again') { N.joined = false; toHost('join', myInfo()); }
    else if (m.type === 'beat') { if (N.joined && m.rev > N.rev) toHost('sync', {}, 0); }
    else if (m.type === 'view' && gotView(m.v)) return;
    if (was) N.onChange();
  }
  function goodGame(g, n) { // 客人收到的 view 基本形狀，壞資料不吃
    return !!g && n >= 2 && n <= 4 && Array.isArray(g.players) && g.players.length === n &&
      Array.isArray(g.tiles) && [16, 24, 32].indexOf(g.tiles.length) >= 0 && // 小地圖格數（舊 26/36/52 已淘汰）
      ['roll', 'act', 'over'].indexOf(g.phase) >= 0 &&
      g.turn >= 0 && g.turn < n && g.turn % 1 === 0 && g.round >= 1;
  }
  function gotView(v) {
    if (!v || !Array.isArray(v.seats) || !Array.isArray(v.who) || (N.joined && v.rev < N.rev) || (v.phase !== 'room' && !goodGame(v.g, v.who.length))) return false;
    if (!v.seats.some(function (s) { return s && s.id === myId(); })) return false; // 還沒登記好
    N.joined = true; N.rev = v.rev; N.round = v.round; N.gid = String(v.gid || ''); N.roomName = String(v.name || '').slice(0, 16);
    N.phase = v.phase === 'playing' || v.phase === 'over' ? v.phase : 'room';
    N.playerCount = Math.max(2, Math.min(4, Math.floor(v.playerCount) || 4));
    N.rounds = E.normRounds(v.rounds, N.playerCount); N.roundsCustom = false; // 客人照房主設定（0＝不限回合）
    N.turnSecs = [0, 30, 60].indexOf(Number(v.turnSecs)) >= 0 ? Number(v.turnSecs) : 60;
    N.level = E.normLevel(v.level); N.animMs = Math.max(0, Math.floor(v.animMs) || 0);
    N.startCash = E.normStartCash(v.startCash, N.playerCount); N.startCashCustom = false; // 客人照房主設定
    N.diceCount = E.normDiceCount(v.diceCount, N.playerCount); N.diceCustom = false;
    N.priceMult = E.normPriceMult(v.priceMult); N.godsEnabled = E.normGodsEnabled(v.godsEnabled); N.bankEnabled = E.normBankEnabled(v.bankEnabled, N.playerCount); N.shopEnabled = E.normShopEnabled(v.shopEnabled); N.aiShopEnabled = E.normAiShopEnabled(v.aiShopEnabled); N.startCardsEnabled = !!v.startCardsEnabled; N.startCards = E.normStartCards(v.startCards) || []; // 客人照房主設定（含電腦商店開關、開局自選卡）
    N.seats = v.seats.slice(0, MAXSEATS).map(function (s) { return Object.assign(clean(s), { on: !!s.on, auto: !!s.auto, spec: !!s.spec }); });
    N.who = v.who.slice(0, 4).map(function (w) { return Object.assign(clean(w), { ai: w.ai ? 1 : 0, off: +w.off || 0, takeover: !!w.takeover }); });
    N.me = playerOf(myId()); N.wins = v.wins || {}; N.hostId = String(v.host || N.hostId);
    N.due = v.ms > 0 ? Date.now() + Math.min(90000, v.ms) : 0;
    N.v = N.phase === 'room' ? null : v.g; N.sent = 0; pause.read(v.stop); auto.seen(); BR.syncVoiceScope(); N.onChange(); return true;
  }
  /* 我要行動：房主直接做，客人送給房主驗證。act({type:'roll'}) 或 act('card',{card:'dice',steps:7}) */
  function act(action, extra) {
    if (typeof action === 'string') action = Object.assign({ type: action }, extra);
    if (!action || !action.type) return false;
    var m = { r: N.round, aid: myId() + '-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e6).toString(36) };
    if (boss()) return hostDo(myId(), action, m);
    if (N.sent && N.sentRev === N.rev && Date.now() - N.sent < 2500) return true; // 上一步還沒回來，不重送
    if (!toHost('act', Object.assign(m, { action: action }))) { BR.toast('連線中，等一下再試'); return false; }
    N.sent = Date.now(); N.sentRev = N.rev; return true;
  }
  function takeover(seat) {
    if (boss()) return hostTakeover(myId(), seat);
    return toHost('takeover', { seat: seat });
  }

  document.addEventListener('visibilitychange', function () {
    if (!N.mode || N.mode === 'solo' || document.hidden) return;
    care.back(); if (N.mode === 'guest' && N.joined) toHost('sync', {}, 0);
    beat();
  });
  window.addEventListener('pagehide', function (e) {
    if (e.persisted || !N.mode || N.mode === 'solo' || N.phase === 'playing') return; // 玩到一半可能只是重新整理
    if (N.mode !== 'host') toHost('bye'); // 房主可能只是重新整理，等他回來（等不到，客人會回大廳／換房主）
  });

  window.RichmanNet = { state: N, BODIES: BODIES, rooms: rooms, onRoom: onRoom, create: create, solo: solo, join: join,
    spectate: join, takeover: takeover, canTakeover: canTakeover, leave: leave, start: start, stop: stop,
    setRoom: setRoom, setBody: setBody, setColor: setColor, updateMe: updateMe,
    act: act, saved: saved, resume: resume, forget: function () { forget(ROOM); }, left: left, boss: boss,
    saveSlots: saveSlots, canSave: canSave, saveSlot: saveSlot, loadSlot: loadSlot, deleteSlot: deleteSlot, SAVE_MAX: SAVE_MAX,
    auto: auto.mine, setAuto: auto.set, canAuto: canAuto,
    off: off, // 0 在、1 電腦幫他玩、2 斷線了等他
    isHost: function () { return N.mode === 'host'; },
    onMessage: function (topic, m) {
      if (N.mode === 'host' && topic === BR.topicToHost()) hostMessage(m);
      else if (N.mode === 'guest' && (topic === BR.topicGuest(myId()) || topic === BR.topicGuest('all'))) guestMessage(m);
    },
    onConnect: function () { care.online(); if (N.mode === 'host') changed(); else if (N.mode === 'guest') { if (N.joined) toHost('sync', {}, 0); beat(); } } };
})();
