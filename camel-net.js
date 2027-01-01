/* 駱駝大賽 camel-net.js — 房間、輪流、電腦代打、倒數、結算揭曉（畫面在 camel.js，規則在 camel-engine.js）
   房主是裁判。駱駝位置全公開，view 直接送大家；只有猜冠軍／墊底的牌在結束前要遮住，
   那是引擎 view 的事（未結束只給 {p}）。整局備份 b 照送供換房主，裡面有猜測的 camel，畫面上絕對不能顯示。
   跟電腦單人玩也走這裡（mode = solo），只是不連線，solo 的玩家就是房主。
   公開連線一條每秒最多約 10 則：房主送出去的都排隊，隔 SEND 毫秒一則。

   狀態機（N.phase 是房間層，g.phase 是引擎層）：
     room    等人／選電腦數，g 可能還留著上一局（over 回來）或 null
     playing g.phase = play（輪流行動）或 legEnd（段結算：所有真人按確認才進下一段，電腦/斷線代打自動確認）
     over    g.phase = final。進 final 那一刻 N.phase 就切 over，但揭曉還沒完：
             reveal.stage = choice（房主選先看冠軍／墊底／跳過）→ flip（房主逐張翻）→ done。
             畫面在 over 且 reveal 未 done 時顯示揭曉流程；wins 計數與 onOver（戰績）
             只在 done 那一刻做一次（recorded 旗標跟著備份走，換房主／重開都不會重複記）。
   揭曉由房主推進、全桌同步（reveal 進 pack 與 snap）。房主是 AI、開了代打或不在線時
   自動推進：choice 預設 champFirst，之後每 1.4 秒翻一張，避免全桌卡住等一個不在的人。 */
(function () {
  'use strict';
  var E = window.CamelEngine, BR = window.__camelBridge;
  if (!E || !BR) return;
  var ROOM = 'catmj-camel-room', SOLO = 'catmj-camel-solo', KEEP = 15 * 60000, MAX = E.MAX, TURN = 60000, SEND = 170;
  var ANIM_MS = 4900, TOAST_MS = 2400, FLIP_MS = 1400; // 段結算停留、擲骰動畫（神秘骰＋一格一格跳＋衝刺）、動作提示停留、自動翻牌間隔
  var AIS = [['張飛', 'zhangfei'], ['關公', 'guangong'], ['劉備', 'liubei'], ['趙雲', 'zhaoyun'], ['孔明', 'glasses']]; // 照 bluff 前五個
  var N = { mode: null, rooms: {}, onChange: function () {}, onRooms: function () {}, onOver: function () {} }, out = [], outTimer = null;
  /* 斷線照顧（app.js 的 roomCare，各遊戲共用）：房主自己斷線或手機睡著時倒數先停，回來重新給這一步的時間 */
  var care = BR.roomCare(N, { sync: function () { toHost('sync', {}, 0); },
    lost: function (who) { if (N.mode === 'host' && busy()) { if (who) rest(); else { again(); return; } } N.onChange(); },
    away: function (s) { if (N.phase === 'playing') pause.away(s, '，輪到他會停下來等'); }, woke: function () { if (N.mode === 'host' && busy()) again(); } });
  /* 換房主（app.js 的 roomHeir，各遊戲共用）：這裡只管備份什麼、接手後從哪裡繼續 */
  var heir = BR.roomHeir(N, { game: 'camel', care: care, snap: snap, take: take, down: down, sync: function () { toHost('sync', {}, 0); }, leave: function () { N.onChange('leave'); }, hold: function () { return pause.box(); } });
  /* 輪到的人斷線就停住等他（app.js 的 roomPause，共用） */
  var pause = BR.roomPause(N, { text: '電腦幫他玩', due: function () { return N.due; }, go: function () { plan(true); changed(); },
    step: function () { var g = N.g; return N.phase === 'playing' && g && g.phase === 'play' && N.who[g.turn] ? { key: N.round + '/' + g.ply, ids: [N.who[g.turn].id], full: TURN } : null; } });
  function off(i) { var w = N.who[i]; return !w || w.ai ? 0 : boss() ? pause.off(w.id) : +w.off || 0; } // 0 在、1 電腦幫他玩、2 斷線了等他
  /* 自己開代打（app.js 的 roomAuto，共用）：記在 seats 的 auto，跟著備份走 */
  var auto = BR.roomAuto(N, { send: function (on) { toHost('auto', { on: on }); }, can: canAuto, turned: turned });
  function canAuto() { return N.phase === 'playing' && N.me >= 0; }
  function turned(id) {
    if (N.g && N.phase === 'playing' && N.g.phase === 'play' && N.g.turn === playerOf(id)) { N.due = 0; plan(true); }
    else if (N.g && (N.g.phase === 'final' || N.g.phase === 'legEnd')) plan(true); // 代打開關牽動揭曉自動推進/段結算自動確認
    changed();
  }
  function busy() { return N.phase === 'playing' || (N.phase === 'over' && N.reveal && N.reveal.stage !== 'done'); } // 還在跑、需要排下一步
  function freshReveal() { return { stage: 'choice', mode: null, idx: 0, list: [] }; }
  function freshLegAck() { return { key: '', acks: {} }; }
  function cleanLegAck(a) {
    var acks = {};
    if (a && a.acks) Object.keys(a.acks).forEach(function (k) { var i = Math.floor(k); if (i >= 0 && i < MAX && a.acks[k]) acks[i] = 1; });
    return { key: a && typeof a.key === 'string' ? a.key.slice(0, 40) : '', acks: acks };
  }
  function cleanReveal(r) {
    var stage = r && ['choice', 'flip', 'done'].indexOf(r.stage) >= 0 ? r.stage : 'choice';
    var mode = r && ['champFirst', 'loserFirst', 'skip'].indexOf(r.mode) >= 0 ? r.mode : null;
    var list = r && Array.isArray(r.list) ? r.list.filter(function (x) { return x && (x.kind === 'switch' || ((x.kind === 'champ' || x.kind === 'loser') && x.p >= 0 && x.p < MAX && x.p % 1 === 0)); })
      .map(function (x) { if (x.kind === 'switch') return { kind: 'switch' }; var o = { kind: x.kind, p: x.p }; if (typeof x.camel === 'string' || typeof x.camel === 'number') o.camel = x.camel; return o; }) : [];
    var idx = Math.max(0, Math.min(list.length, Math.floor(r && r.idx) || 0));
    if (stage === 'flip' && idx >= list.length) stage = 'done';
    if (stage === 'choice') { mode = null; idx = 0; list = []; }
    return { stage: stage, mode: mode, idx: idx, list: list };
  }
  function snap() {
    return { ts: Date.now(), id: myId(), token: N.token, roomName: N.roomName, seats: N.seats, who: N.who, ai: N.ai, level: N.level,
      round: N.round, gid: N.gid, rev: N.rev, epoch: N.epoch, wins: N.wins, g: N.g, phase: N.phase, reveal: N.reveal, legAck: N.legAck, recorded: N.recorded, animSeq: N.animSeq, pause: N.pause };
  }
  var KEPT = ['seats', 'who', 'ai', 'level', 'round', 'gid', 'wins', 'g', 'phase', 'reveal', 'legAck', 'recorded', 'animSeq', 'pause'];
  function take(s) {
    var l = N.due ? N.due - N.lastHost : 0;
    out = []; KEPT.forEach(function (k) { N[k] = s[k]; }); N.reveal = cleanReveal(s.reveal); N.legAck = cleanLegAck(s.legAck); N.rev = s.rev + 5; N.me = playerOf(myId()); auto.take(); N.sent = 0; N.adAt = 0;
    pause.carry(l); if (busy()) stepped(); else { N.due = 0; dropOff(); changed(); } // 接手時可能正卡在揭曉中途，照 reveal 接著推
  }
  function down() { rest(); out = []; N.g = null; N.v = null; N.sent = 0; N.rev = 0; N.reveal = freshReveal(); N.legAck = freshLegAck(); N.recorded = false; forget(ROOM); N.onChange(); knock(N.token, 0); }
  function rest() { clearTimeout(N.stepTimer); N.due = 0; }
  function again() { rest(); plan(true); changed(); }
  reset();
  function reset() {
    clearTimeout(N.stepTimer); clearInterval(N.timer); out = [];
    N.mode = null; N.phase = ''; N.token = null; N.roomName = ''; N.hostId = ''; N.seats = []; N.who = []; N.me = -1; N.ai = 0; N.level = 'normal';
    N.round = 0; N.gid = ''; N.rev = 0; N.wins = {}; N.g = null; N.v = null; N.due = 0; N.lastHost = 0; N.joined = false; N.sent = 0;
    N.reveal = freshReveal(); N.legAck = freshLegAck(); N.recorded = false; N.animSeq = -1; N.stepSeq = 0; N.planKey = ''; N.createdAt = 0; care.reset(); heir.reset(); pause.reset(); auto.clear();
  }
  function boss() { return N.mode === 'host' || N.mode === 'solo'; }
  function myId() { return BR.state.clientId; }
  function clean(m) { return { id: String(m.id || '').slice(0, 60), name: String(m.name || '').trim().slice(0, 10) || '家人', avatar: BR.normalizeAvatarId(m.avatar, 'handsome') }; }
  function myInfo() { return clean({ id: myId(), name: BR.state.nickname, avatar: BR.state.avatarId }); }
  function seatOf(id) { return N.seats.filter(function (s) { return s.id === id; })[0]; }
  function playerOf(id) { for (var i = 0; i < N.who.length; i++) if (N.who[i].id === id) return i; return -1; }
  function away(i) { return off(i) === 1; } // 真人走了、自己開了代打，或房主說不等了：電腦幫他玩
  function toHost(type, extra, qos) { return BR.mqttPublish(BR.topicToHost(), heir.stamp(Object.assign({ game: 'camel', type: type, id: myId() }, extra)), qos); }
  /* 房主送出的排隊送；「大家的畫面」只留最新一份 */
  function send(id, type, extra, qos) {
    if (N.mode !== 'host') return;
    if (type === 'view') out = out.filter(function (m) { return m.id !== id || m.type !== type; });
    out.push({ id: id, type: type, extra: extra, qos: qos, token: N.token }); if (!outTimer) pump();
  }
  function pump() {
    var m = out.shift(); if (!m) { outTimer = null; return; }
    post(m); outTimer = setTimeout(pump, SEND);
  }
  function post(m) { if (m.token === N.token) BR.mqttPublish(BR.topicGuest(m.id), heir.stamp(Object.assign({ game: 'camel', type: m.type }, typeof m.extra === 'function' ? m.extra() : m.extra)), m.qos); }
  function full() { return { v: pack(), b: snap() }; } // 畫面＋整局備份

  /* ---------- 大廳的房間清單 ---------- */
  function onRoom(m) {
    if (m.type === 'camel-closed') { if (N.rooms[m.roomId] && N.rooms[m.roomId].hostId === m.hostClientId) delete N.rooms[m.roomId]; }
    else if (m.type === 'camel-room' && /^[0-9a-f]{20,80}$/.test(m.roomId))
      N.rooms[m.roomId] = { roomId: m.roomId, hostId: String(m.hostClientId || ''), name: String(m.name || '').slice(0, 16) || '駱駝房間',
        humans: Math.max(1, Math.min(MAX, Math.floor(m.humans) || 1)), playing: m.status === 'playing', ts: Date.now() };
    N.onRooms();
  }
  function rooms() {
    var now = Date.now();
    Object.keys(N.rooms).forEach(function (k) { if (now - N.rooms[k].ts > 12000) delete N.rooms[k]; });
    return Object.keys(N.rooms).map(function (k) { return N.rooms[k]; }).sort(function (a, b) { return a.playing - b.playing || (a.name < b.name ? -1 : 1); });
  }
  function publishAd() {
    var now = Date.now(); if (N.mode !== 'host' || now - (N.adAt || 0) < 1500) return; N.adAt = now; // 不用每動一步就喊一次
    BR.mqttPublish(BR.topicHallRooms(), { type: 'camel-room', roomId: N.token, hostClientId: myId(), name: N.roomName,
      humans: N.seats.filter(function (s) { return s.on; }).length, status: N.phase === 'playing' ? 'playing' : 'waiting',
      hostName: (N.seats[0] && N.seats[0].name) || '', createdAt: N.createdAt || (N.createdAt = Date.now()) }, 0);
  }

  /* ---------- 進出 ---------- */
  function enter(mode, token, name) {
    reset(); N.adAt = 0; N.mode = mode; N.token = token; N.roomName = name; N.phase = 'room';
    N.timer = setInterval(beat, 2000); if (mode !== 'solo') { BR.enterRoom(token, name); care.enter(); heir.enter(); }
  }
  function create() {
    var me = myInfo(); var b = BR.newRoom(me.name); enter('host', b.token, b.name);
    N.hostId = me.id; N.seats = [Object.assign(me, { on: true, seen: 0 })]; N.joined = true; b.fill(N); changed();
  }
  function solo(ai, level) {
    var me = myInfo(); enter('solo', null, ''); N.hostId = me.id; N.seats = [Object.assign(me, { on: true, seen: 0 })]; N.joined = true;
    N.ai = Math.max(1, Math.min(MAX - 1, Math.floor(ai) || 1)); N.level = E.normLevel(level); return start();
  }
  function join(room) {
    enter('guest', room.roomId, room.name); N.hostId = room.hostId; N.lastHost = Date.now(); N.onChange(); knock(room.roomId, 0);
  }
  function knock(token, n) { // 剛訂閱時可能還沒準備好，沒進去就再敲一次
    if (N.token !== token || N.joined || n > 6) return;
    toHost('join', myInfo()); setTimeout(function () { knock(token, n + 1); }, 600);
  }
  function sayClosed() { out = []; post({ id: 'all', type: 'closed', token: N.token }); BR.mqttPublish(BR.topicHallRooms(), { type: 'camel-closed', roomId: N.token, hostClientId: myId() }, 1); }
  function leave(keep) {
    var m = N.mode; if (!m) return;
    if (m === 'host') { if (!heir.give()) sayClosed(); out = []; forget(ROOM); } else if (m === 'guest') toHost('bye'); else if (!keep) forget(SOLO);
    reset(); if (m !== 'solo') BR.leaveRoom();
  }
  /* 網頁關掉重開：盤面記在自己手機（連線 15 分鐘內、單人不限時；揭曉翻到一半也算，done 了就不用回來） */
  function forget(k) { try { localStorage.removeItem(k); } catch (e) {} }
  function save() {
    try { localStorage.setItem(N.mode === 'solo' ? SOLO : ROOM, JSON.stringify(snap())); } catch (e) {}
  }
  function saved(isSolo) {
    try {
      var s = JSON.parse(localStorage.getItem(isSolo ? SOLO : ROOM)), g = s && s.g;
      return s && s.id === myId() && Array.isArray(s.who) && Array.isArray(s.seats) && goodGame(g, s.who.length) &&
        (s.phase === 'playing' || (s.phase === 'over' && cleanReveal(s.reveal).stage !== 'done')) && (isSolo || Date.now() - s.ts < KEEP) ? s : null;
    } catch (e) { return null; }
  }
  function resume(isSolo) {
    var s = saved(isSolo); if (!s) return false;
    enter(isSolo ? 'solo' : 'host', s.token, s.roomName); N.hostId = myId(); N.joined = true; N.epoch = s.epoch || 0;
    KEPT.forEach(function (k) { N[k] = s[k]; }); N.reveal = cleanReveal(s.reveal); N.legAck = cleanLegAck(s.legAck);
    N.rev = s.rev + 5; N.me = playerOf(myId()); N.seats.forEach(function (x) { x.seen = Date.now(); x.on = true; if (x.id === myId()) x.auto = false; }); // 回來就是自己玩
    stepped(); if (!isSolo) BR.syncVoiceScope(); return true;
  }
  function updateMe() { if (N.mode === 'guest') toHost('join', myInfo()); else if (boss()) { rename(myInfo()); changed(); } }
  function rename(info) { Object.assign(seatOf(info.id), info); N.who.forEach(function (w) { if (w.id === info.id) Object.assign(w, info); }); }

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
  function dropOff() { N.seats = N.seats.filter(function (s) { return s.on; }); N.ai = Math.min(N.ai, MAX - N.seats.length); }

  /* ---------- 房主 ---------- */
  function left() { return N.due ? Math.max(0, N.due - Date.now()) : 0; }
  function pack() {
    return { rev: N.rev, phase: N.phase, round: N.round, gid: N.gid, name: N.roomName, host: N.hostId, stop: pause.held(), wins: N.wins, ai: N.ai, level: N.level, ms: left(), reveal: N.reveal, legAck: N.legAck,
      who: N.who.map(function (w, i) { return { id: w.id, name: w.name, avatar: w.avatar, ai: w.ai ? 1 : 0, off: off(i) }; }),
      seats: N.seats.map(function (s) { return { id: s.id, name: s.name, avatar: s.avatar, on: s.on, auto: s.auto ? 1 : 0 }; }), g: N.v };
  }
  function changed() {
    if (!boss()) return;
    N.rev++; N.v = N.g && E.view(N.g);
    if (N.seats.length > 1) send('all', 'view', full);
    save(); publishAd(); N.onChange();
  }
  function setRoom(o) {
    if (!boss() || N.phase === 'playing') return;
    if ('ai' in o) N.ai = Math.max(0, Math.min(MAX - N.seats.length, Math.floor(o.ai) || 0));
    if ('level' in o) N.level = E.normLevel(o.level);
    changed();
  }
  function start() {
    if (!boss() || N.phase === 'playing') return false;
    dropOff(); if (N.seats.length + N.ai < 2) { changed(); return false; }
    var names = N.seats.map(function (s) { return s.name; });
    /* 開局先抓位：真人＋電腦（Muse 也是座位真人）全部隨機打亂行動順序，不要永遠真人後面接電腦；
       who 順序＝行動順序＝畫面玩家列順序，引擎 turn 0 就是抓位第一個。再來一局 start() 重跑所以重新抓位 */
    N.who = E.shuffled(N.seats.map(clean).concat(AIS.filter(function (a) { return names.indexOf(a[0]) < 0; }).slice(0, N.ai).map(function (a, i) { return { id: 'ai-' + i, name: a[0], avatar: BR.normalizeAvatarId(a[1], 'handsome'), ai: 1 }; })));
    N.me = playerOf(myId()); N.round++; N.gid = Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e9).toString(36); N.g = E.newGame(N.who.length, Math.floor(Math.random() * 1000000000)); N.phase = 'playing';
    N.reveal = freshReveal(); N.legAck = freshLegAck(); N.recorded = false; N.animSeq = -1; pause.start(); N.seats.forEach(function (s) { s.auto = false; }); // 新的一局都從自己玩開始
    stepped(); BR.syncVoiceScope(); return true;
  }
  function stop() { // 房主先結束這局（揭曉翻到一半也可以停，就不記戰績）
    if (!boss() || (N.phase !== 'playing' && N.phase !== 'over')) return;
    clearTimeout(N.stepTimer); N.g = null; N.v = null; N.phase = 'room'; N.due = 0; N.reveal = freshReveal(); N.legAck = freshLegAck(); N.recorded = false;
    forget(N.mode === 'solo' ? SOLO : ROOM); changed();
  }
  /* 剛有人行動：下一步至少等提示／動畫播完，讓大家看清楚誰做了什麼。
     同一動作只等一次（animSeq 記住，段結算／揭曉／換房主都不重等） */
  function takeAnim() {
    var ev = N.g && N.g.lastEvent; if (!ev) return 0;
    if (['roll', 'bet', 'tile', 'guess'].indexOf(ev.type) < 0) return 0;
    var seq = typeof ev.seq === 'number' ? ev.seq : N.g.ply;
    if (seq === N.animSeq) return 0; N.animSeq = seq;
    return ev.type === 'roll' ? ANIM_MS : TOAST_MS;
  }
  /* 猜冠軍／墊底的押注牌（照下注先後排）：優先讀引擎 g，讀不到就讀 view（view 未結束只有 {p}，final 才有 camel） */
  function guesses(kind) {
    var src = [N.g, N.v], i, a;
    for (i = 0; i < src.length; i++) {
      var o = src[i]; if (!o) continue;
      a = (o.guesses && o.guesses[kind]) || o[kind + 'Guesses'] || (Array.isArray(o[kind]) ? o[kind] : null) || (o.guess && o.guess[kind]);
      if (Array.isArray(a)) return a.filter(function (x) { return x && x.p >= 0 && x.p < MAX; }).map(function (x) {
        var r = { kind: kind, p: x.p }; if (typeof x.camel === 'string' || typeof x.camel === 'number') r.camel = x.camel; return r;
      });
      if (Array.isArray(o.guesses)) return o.guesses.filter(function (x) { return x && x.kind === kind && x.p >= 0 && x.p < MAX; }).map(function (x) {
        var r = { kind: kind, p: x.p }; if (typeof x.camel === 'string' || typeof x.camel === 'number') r.camel = x.camel; return r;
      });
    }
    return [];
  }
  /* 翻牌順序：兩副牌分開翻、不可混。先看冠軍＝只翻冠軍押注牌，翻完過場（switch）再翻墊底押注牌；
     先看墊底反之。每副內從最後押的人開始翻、最先押的最後翻。switch 是一步過場，房主按了才換副 */
  function flipList(mode) {
    var champ = guesses('champ').reverse(), loser = guesses('loser').reverse();
    var first = mode === 'loserFirst' ? loser : champ, second = mode === 'loserFirst' ? champ : loser;
    return first.length && second.length ? first.concat([{ kind: 'switch' }], second) : first.concat(second);
  }
  function autoReveal() { // 房主不在／開代打／是 AI：自動推進揭曉
    var hs = seatOf(N.hostId), hp = N.who[playerOf(N.hostId)], ms = seatOf(myId());
    return !!((hp && hp.ai) || (hs && (hs.auto || !hs.on)) || (ms && ms.auto));
  }
  function chooseReveal(mode) {
    N.reveal.mode = mode; N.reveal.list = flipList(mode); N.reveal.idx = 0;
    N.reveal.stage = mode === 'skip' || !N.reveal.list.length ? 'done' : 'flip'; // 沒人猜過就沒牌可翻，直接結算
    stepped();
  }
  function flipNext() {
    N.reveal.idx++;
    if (N.reveal.idx >= N.reveal.list.length) N.reveal.stage = 'done';
    stepped();
  }
  function finish() { // reveal done 那一刻：wins＋戰績只做這一次
    if (N.recorded) { N.due = 0; changed(); return; }
    N.recorded = true; clearTimeout(N.stepTimer); N.due = 0;
    var best = -Infinity, i;
    var win = N.g.final && N.g.final.winner;
    if (win >= 0 && win < N.who.length && win % 1 === 0) { var w = N.who[win]; if (w) N.wins[w.id] = (N.wins[w.id] || 0) + 1; }
    else { // 引擎沒給 winner 就照金幣最高（同分並列都算贏）
      for (i = 0; i < N.who.length; i++) best = Math.max(best, N.g.coins[i] || 0);
      for (i = 0; i < N.who.length; i++) if ((N.g.coins[i] || 0) === best) N.wins[N.who[i].id] = (N.wins[N.who[i].id] || 0) + 1;
    }
    changed(); if (N.mode === 'solo') forget(SOLO); N.onOver(E.record(N.g, N.who, Date.now()));
  }
  /* 每動一步之後：算倒數、送出去、排下一步 */
  function stepped() {
    if (!N.g) return;
    N.stepSeq++;
    if (N.g.phase === 'final') {
      if (N.phase === 'playing') N.phase = 'over'; // 揭曉期間 phase 就是 over，畫面看 reveal.stage 分
      if (N.reveal.stage === 'done') { finish(); return; }
      plan(true); changed(); return;
    }
    N.due = 0; plan(true); changed();
  }
  function plan(fresh) {
    clearTimeout(N.stepTimer); if (!boss() || !N.g || N.lost || !busy()) return;
    var g = N.g, seq = N.stepSeq, p = g.turn, key, delay, run, grace = 0;
    if (g.phase === 'legEnd') {
      ensureLegAck();
      if (!legAckDone()) { takeAnim(); N.due = 0; N.planKey = 'leg-ack:' + g.leg + ':' + g.ply; return; } // 等所有真人確認，不自動關
      key = 'leg' + g.leg + ':' + g.ply; delay = takeAnim() + 600;
      run = function () { N.legAck = freshLegAck(); E.nextLeg(g); stepped(); };
    } else if (g.phase === 'final') {
      if (!autoReveal()) { takeAnim(); N.due = 0; N.planKey = 'reveal-manual'; return; } // 等房主按，不設倒數
      key = 'reveal:' + N.reveal.stage + ':' + N.reveal.idx; delay = takeAnim() + FLIP_MS;
      run = N.reveal.stage === 'choice' ? function () { chooseReveal('champFirst'); } : flipNext;
    } else if (N.who[p] && (N.who[p].ai || away(p))) {
      key = 'ai:' + g.ply + ':' + p; delay = takeAnim() + 1700 + Math.random() * 1100 + (g.ply === 0 ? 2200 : 0); // 開局先讓抓位提示看清楚 // 提示／動畫播完才開始想，每步間隔約 4 秒以上看得清楚
      run = function () { aiTurn(p); };
    } else if (N.mode === 'solo') { takeAnim(); N.due = 0; N.planKey = 'solo:' + g.ply; return; } // 自己跟電腦玩：慢慢想（動畫由畫面擋操作）
    else if (pause.stuck(fresh ? 0 : N.due)) { takeAnim(); N.due = 0; N.planKey = 'wait:' + g.ply; return; } // 輪到的人斷線：停住等他
    else {
      key = 'human:' + g.ply + ':' + p; grace = 600; if (key !== N.planKey) fresh = true;
      pause.clock(fresh, takeAnim() + TURN); N.planKey = key; delay = 0; // 倒數含動畫時間，客人畫面才對得上
      run = function () {
        if (pause.expire()) { N.stepTimer = setTimeout(function () { if (N.g === g && N.stepSeq === seq) { plan(); changed(); } }, 1000); return; }
        try { E.auto(g, p); } catch (e) {} stepped();
      };
      fresh = false;
    }
    if (fresh || key !== N.planKey || !N.due) N.due = Date.now() + delay; // 換人／換分支才重算 due，同一步重排不重置倒數
    N.planKey = key;
    N.stepTimer = setTimeout(function () { if (N.g === g && N.stepSeq === seq && busy() && !care.wait()) run(); }, left() + grace);
  }
  function aiTurn(p) {
    var g = N.g, ok = false;
    try { ok = E.apply(g, p, E.think(g, p, N.level)); } catch (e) {}
    if (!ok) { try { E.auto(g, p); } catch (e) {} }
    stepped();
  }
  function ensureLegAck() { // 段結算確認：電腦與斷線/代打真人自動確認，在線真人要自己按
    if (!N.g || N.g.phase !== 'legEnd') return;
    var key = N.g.leg + ':' + N.g.ply;
    if (!N.legAck || N.legAck.key !== key) N.legAck = { key: key, acks: {} };
    N.who.forEach(function (w, i) { if (w.ai || off(i)) N.legAck.acks[i] = 1; });
  }
  function legAckDone() {
    return N.who.every(function (w, i) { return w.ai || off(i) || (N.legAck && N.legAck.acks[i]); });
  }
  function skip() { if (boss()) hostDo(myId(), 'leg-ack', { r: N.round, ply: N.g && N.g.ply }); } // 相容舊呼叫：房主自己確認
  function hostReveal(id, type, m) { // 揭曉只有房主能推（客人送來的一律不理，畫面也不該給他按鈕）
    if (id !== N.hostId || N.phase !== 'over' || !N.g || N.g.phase !== 'final' || m.r !== N.round) return false;
    if (type === 'reveal' && N.reveal.stage === 'choice' && ['champFirst', 'loserFirst', 'skip'].indexOf(m.mode) >= 0) { chooseReveal(m.mode); return true; }
    if (type === 'flip' && N.reveal.stage === 'flip') { flipNext(); return true; }
    return false;
  }
  function hostDo(id, type, m) {
    if (type === 'reveal' || type === 'flip') return hostReveal(id, type, m);
    if (type === 'leg-ack') {
      var li = playerOf(id);
      if (N.phase !== 'playing' || !N.g || N.g.phase !== 'legEnd' || li < 0 || m.r !== N.round) return false;
      ensureLegAck(); N.legAck.acks[li] = 1; stepped(); return true;
    }
    var i = playerOf(id); if (N.phase !== 'playing' || !N.g || N.g.phase !== 'play' || i < 0 || m.r !== N.round || m.ply !== N.g.ply) return false;
    var ok = type === 'bet' ? E.bet(N.g, i, m.camel) : type === 'roll' ? E.roll(N.g, i) :
      type === 'tile' ? E.tile(N.g, i, m.pos, m.dir) : type === 'guess' ? E.guess(N.g, i, m.kind, m.camel) : false;
    if (!ok) return false;
    stepped(); return true;
  }
  function hostMessage(m) {
    if (heir.hostHear(m)) return;
    var id = String(m.id || ''), s = seatOf(id), came = false; if (!id || id === myId()) return;
    if (m.type === 'join') {
      var info = clean(m);
      if (s) { came = pause.heard(s, true); rename(info); s.on = true; s.seen = Date.now(); }
      else {
        if (N.seats.length >= MAX) { send(id, 'full'); return; }
        s = Object.assign(info, { on: true, seen: Date.now() }); N.seats.push(s); N.ai = Math.min(N.ai, MAX - N.seats.length);
        BR.toast(info.name + ' 進來了' + (N.phase === 'playing' && playerOf(id) < 0 ? '，先觀戰' : '')); BR.sfx('chat');
      }
      if (came) plan(); changed(); return;
    }
    if (!s) { if (m.type === 'ping' || m.type === 'sync') send(id, 'again', {}, 0); return; }
    came = m.type !== 'bye' && pause.heard(s); var was = s.on; s.seen = Date.now(); s.on = true;
    if (m.type === 'bye') {
      N.seats = N.seats.filter(function (x) { return x !== s; });
      BR.toast(s.name + ' 離開了' + (N.phase === 'playing' && playerOf(id) >= 0 ? '，電腦代打' : '')); plan(); changed(); return;
    }
    if (came) { plan(); changed(); } else if (!was) changed();
    if (m.type === 'auto') { if (!auto.hear(s, m.on)) send(id, 'view', full); return; }
    if (m.type === 'sync') send(id, 'view', full);
    else if (m.type !== 'ping' && !hostDo(id, m.type, m)) send(id, 'view', full);
  }

  /* ---------- 客人 ---------- */
  function guestMessage(m) {
    if (heir.hear(m)) return;
    if (m.type === 'closed') { BR.toast('房主關閉房間了'); N.onChange('closed'); return; }
    if (m.type === 'full') { BR.toast('房間滿了（最多 ' + MAX + ' 個人）'); N.onChange('closed'); return; }
    var was = care.heard();
    if (m.type === 'again') { N.joined = false; toHost('join', myInfo()); }
    else if (m.type === 'beat') { if (N.joined && m.rev > N.rev) toHost('sync', {}, 0); }
    else if (m.type === 'view' && gotView(m.v)) return;
    if (was) N.onChange();
  }
  function goodGame(g, n) { // 客人收到的 view 基本形狀，壞資料不吃（g 可能是 view 也可能是備份裡的整局，形狀同查）
    return !!g && g.n === n && n >= 2 && n <= MAX && Array.isArray(g.coins) && g.coins.length === n &&
      g.coins.every(function (x) { return typeof x === 'number' && isFinite(x); }) &&
      !!g.stacks && typeof g.stacks === 'object' && !Array.isArray(g.stacks) &&
      ['play', 'legEnd', 'final'].indexOf(g.phase) >= 0 &&
      g.turn >= -1 && g.turn < n && g.turn % 1 === 0 && g.ply >= 0 && g.ply % 1 === 0 && g.leg >= 0 && g.leg % 1 === 0;
  }
  function gotView(v) {
    if (!v || !Array.isArray(v.seats) || !Array.isArray(v.who) || (N.joined && v.rev < N.rev) || (v.phase !== 'room' && !goodGame(v.g, v.who.length))) return false;
    if (!v.seats.some(function (s) { return s && s.id === myId(); })) return false; // 還沒登記好
    N.joined = true; N.rev = v.rev; N.round = v.round; N.gid = String(v.gid || ''); N.roomName = String(v.name || '').slice(0, 16); N.phase = v.phase === 'playing' || v.phase === 'over' ? v.phase : 'room';
    N.seats = v.seats.slice(0, MAX).map(function (s) { return Object.assign(clean(s), { on: !!s.on, auto: !!s.auto }); });
    N.who = v.who.slice(0, MAX).map(function (w) { return Object.assign(clean(w), { ai: w.ai ? 1 : 0, off: +w.off || 0 }); });
    N.me = playerOf(myId()); N.wins = v.wins || {}; N.ai = Math.max(0, Math.min(MAX - 1, Math.floor(v.ai) || 0)); N.level = E.normLevel(v.level);
    N.reveal = cleanReveal(v.reveal); N.legAck = cleanLegAck(v.legAck); N.due = v.ms > 0 ? Date.now() + Math.min(TURN + ANIM_MS + 1000, v.ms) : 0;
    N.v = N.phase === 'room' ? null : v.g; N.sent = 0; pause.read(v.stop); auto.seen(); BR.syncVoiceScope(); N.onChange(); return true;
  }
  /* 我要行動：房主直接做，客人送給房主。沒送出去回傳 false */
  function act(type, extra) {
    var m = Object.assign({ r: N.round, ply: N.v && N.v.ply }, extra);
    if (boss()) return hostDo(myId(), type, m);
    if (type !== 'leg-ack' && N.sent && Date.now() - N.sent < 3000) return true;
    if (!toHost(type, m)) { BR.toast('連線中，等一下再試'); return false; }
    N.sent = Date.now(); return true;
  }

  document.addEventListener('visibilitychange', function () {
    if (!N.mode || N.mode === 'solo' || document.hidden) return;
    care.back(); if (N.mode === 'guest' && N.joined) toHost('sync', {}, 0);
    beat();
  });
  window.addEventListener('pagehide', function (e) {
    if (e.persisted || !N.mode || N.mode === 'solo' || N.phase === 'playing') return; // 玩到一半可能只是重新整理
    if (N.mode !== 'host') toHost('bye'); // 房主可能只是重新整理，等他回來（等不到，客人 25 秒後會回大廳／換房主）
  });

  window.CamelNet = { state: N, TURN: TURN, AIS: AIS, rooms: rooms, onRoom: onRoom, create: create, solo: solo, join: join, leave: leave, start: start, stop: stop, skip: skip, setRoom: setRoom, updateMe: updateMe,
    act: act, saved: saved, resume: resume, forget: function () { forget(ROOM); }, left: left, boss: boss, auto: auto.mine, setAuto: auto.set, canAuto: canAuto,
    off: off, // 0 在、1 電腦幫他玩、2 斷線了等他
    isHost: function () { return N.mode === 'host'; },
    onMessage: function (topic, m) {
      if (N.mode === 'host' && topic === BR.topicToHost()) hostMessage(m);
      else if (N.mode === 'guest' && (topic === BR.topicGuest(myId()) || topic === BR.topicGuest('all'))) guestMessage(m);
    },
    onConnect: function () { care.online(); if (N.mode === 'host') changed(); else if (N.mode === 'guest') { if (N.joined) toHost('sync', {}, 0); beat(); } } };
})();
