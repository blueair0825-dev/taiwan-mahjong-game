/* 十一點半 eleven-net.js — 房間、輪流當莊、電腦代打、倒數（畫面在 eleven.js，規則在 eleven-engine.js）。照 bluff-net.js 改的
   房主是裁判：暗牌和還在咪的牌各自只送給本人（mine），翻開才公布給大家（view）。
   房主不見時別人要能接手（app.js 的 roomHeir），所以 view 會附整局備份 b，裡面有牌堆和大家的暗牌，畫面上絕對不能顯示。
   跟電腦單人玩也走這裡（mode = solo），只是不連線，籌碼記在自己手機。
   一桌（playing）會一局接一局：g.phase 是 bet 押注、play 補牌、over 看輸贏；over 倒數完自動下一局。 */
(function () {
  'use strict';
  var E = window.ElevenEngine, BR = window.__elevenBridge;
  if (!E || !BR) return;
  var ROOM = 'catmj-eleven-room', SOLO = 'catmj-eleven-solo2', OLD = 'catmj-eleven-solo', KEEP = 15 * 60000, MAX = E.MAX, TURN = 30000, PEEK = 15000, SEND = 170, GONE = 5 * 60000;
  var AIS = [['張飛', 'zhangfei', 0.52], ['關公', 'guangong', 0.43], ['劉備', 'liubei', 0.35], ['趙雲', 'zhaoyun', 0.45], ['孔明', 'glasses', 0.38], ['黃忠', 'uncle', 0.48]]; // 最後是敢冒多大的爆牌機會
  var N = { mode: null, rooms: {}, onChange: function () {}, onRooms: function () {} }, out = [], outTimer = null;
  /* 斷線照顧（app.js 的 roomCare，各遊戲共用）：房主自己斷線或手機睡著時倒數先停，回來重新給這一步的時間 */
  var care = BR.roomCare(N, { sync: function () { toHost('sync', {}, 0); },
    lost: function (who) { if (N.mode === 'host' && N.phase === 'playing') { if (who) rest(); else { again(); return; } } N.onChange(); },
    away: function (s) { s.gone = Date.now(); if (N.phase === 'playing') pause.away(s, playerOf(s.id) >= 0 ? '，輪到他會停下來等' : ''); }, woke: function () { if (N.mode === 'host' && N.phase === 'playing') again(); } });
  function rest() { clearTimeout(N.stepTimer); N.due = 0; }
  function again() { rest(); plan(true); changed(); }
  /* 換房主（app.js 的 roomHeir，各遊戲共用）：這裡只管備份什麼、接手後從哪裡繼續 */
  var heir = BR.roomHeir(N, { game: 'eleven', care: care, snap: snap, take: take, down: down, sync: function () { toHost('sync', {}, 0); }, leave: function () { N.onChange('leave'); }, hold: function () { return pause.box(); } });
  /* 斷線就停住等他（app.js 的 roomPause，共用）：押注時大家照押，只剩他才停；補牌時輪到他才停 */
  var pause = BR.roomPause(N, { text: '電腦幫他玩', due: function () { return N.due; }, go: function () { plan(true); changed(); },
    step: function () {
      var g = N.g; if (N.phase !== 'playing' || !g || (g.phase !== 'bet' && g.phase !== 'play')) return null;
      if (g.phase === 'bet') return { key: N.round + '/bet', full: TURN, ids: N.who.filter(function (w, i) { return !w.ai && ((i !== g.dealer && !g.bets[i]) || g.money[i] < E.BETS[0]); }).map(function (w) { return w.id; }) };
      return { key: N.round + '/' + g.ply, full: g.pend ? PEEK : TURN, ids: N.who[g.turn] ? [N.who[g.turn].id] : [] };
    } });
  function off(i) { var w = N.who[i]; return !w || w.ai ? 0 : boss() ? pause.off(w.id) : +w.off || 0; } // 0 在、1 電腦幫他玩、2 斷線了等他
  function snap() { return { ts: Date.now(), id: myId(), token: N.token, roomName: N.roomName, seats: N.seats, who: N.who, ai: N.ai, round: N.round, rev: N.rev, epoch: N.epoch, bank: N.bank, lap: N.lap, rank: N.rank, ready: N.ready, g: N.g, phase: N.phase, pause: N.pause }; }
  var KEPT = ['seats', 'who', 'ai', 'round', 'bank', 'lap', 'rank', 'g', 'phase', 'pause'];
  function take(s) {
    var l = N.due ? N.due - N.lastHost : 0;
    out = []; KEPT.forEach(function (k) { N[k] = s[k]; }); N.ready = s.ready || []; N.rev = s.rev + 5; N.me = playerOf(myId()); N.got = null; N.sent = 0; N.go = false; N.adAt = 0; rest();
    N.seats.forEach(function (x) { if (!x.on) x.gone = Date.now(); }); // 每支手機的時鐘不一樣，從現在重新算他離開多久
    pause.carry(l); if (N.phase === 'playing') { plan(true); changed(); deal(); } else { dropOff(); changed(); }
  }
  function down() { rest(); out = []; N.g = null; N.mine = null; N.got = null; N.sent = 0; N.rev = 0; forget(ROOM); N.onChange(); knock(N.token, 0); }
  reset();
  function reset() {
    clearTimeout(N.stepTimer); clearInterval(N.timer); out = [];
    N.mode = null; N.phase = ''; N.token = null; N.roomName = ''; N.hostId = ''; N.seats = []; N.who = []; N.me = -1; N.ai = 0;
    N.round = 0; N.rev = 0; N.bank = {}; N.lap = 0; N.rank = false; N.ready = []; N.g = null; N.v = null; N.mine = null; N.got = null; N.due = 0; N.lastHost = 0; N.joined = false; N.sent = 0; N.games = 0; N.wins = 0; care.reset(); heir.reset(); pause.reset();
  }
  function boss() { return N.mode === 'host' || N.mode === 'solo'; }
  function myId() { return BR.state.clientId; }
  function clean(m) { return { id: String(m.id || '').slice(0, 60), name: String(m.name || '').trim().slice(0, 10) || '家人', avatar: BR.normalizeAvatarId(m.avatar, 'handsome') }; }
  function myInfo() { return clean({ id: myId(), name: BR.state.nickname, avatar: BR.state.avatarId }); }
  function seatOf(id) { return N.seats.filter(function (s) { return s.id === id; })[0]; }
  function playerOf(id) { for (var i = 0; i < N.who.length; i++) if (N.who[i].id === id) return i; return -1; }
  function auto(i) { return !!N.who[i].ai || off(i) === 1; } // 電腦，或真人走了、房主說不等了
  function toHost(type, extra, qos) { return BR.mqttPublish(BR.topicToHost(), heir.stamp(Object.assign({ game: 'eleven', type: type, id: myId() }, extra)), qos); }
  /* 房主送出的排隊送；「大家的畫面」只留最新一份 */
  function send(id, type, extra, qos) {
    if (N.mode !== 'host') return;
    if (type === 'view' || type === 'mine') out = out.filter(function (m) { return m.id !== id || m.type !== type; });
    out.push({ id: id, type: type, extra: extra, qos: qos, token: N.token }); if (!outTimer) pump();
  }
  function pump() { var m = out.shift(); if (!m) { outTimer = null; return; } post(m); outTimer = setTimeout(pump, SEND); }
  function post(m) { if (m.token === N.token) BR.mqttPublish(BR.topicGuest(m.id), heir.stamp(Object.assign({ game: 'eleven', type: m.type }, typeof m.extra === 'function' ? m.extra() : m.extra)), m.qos); }
  function full() { return { v: pack(), b: snap() }; } // 畫面＋整局備份

  /* ---------- 大廳的房間清單 ---------- */
  function onRoom(m) {
    if (m.type === 'eleven-closed') { if (N.rooms[m.roomId] && N.rooms[m.roomId].hostId === m.hostClientId) delete N.rooms[m.roomId]; }
    else if (m.type === 'eleven-room' && /^[0-9a-f]{20,80}$/.test(m.roomId))
      N.rooms[m.roomId] = { roomId: m.roomId, hostId: String(m.hostClientId || ''), name: String(m.name || '').slice(0, 16) || '十一點半房間',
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
    BR.mqttPublish(BR.topicHallRooms(), { type: 'eleven-room', roomId: N.token, hostClientId: myId(), hostName: (seatOf(myId()) || {}).name || BR.state.nickname || '', createdAt: N.roomCreatedAt || 0, name: N.roomName,
      humans: N.seats.filter(function (s) { return s.on; }).length, status: N.phase === 'playing' ? 'playing' : 'waiting' }, 0);
  }

  /* ---------- 進出 ---------- */
  function enter(mode, token, name) {
    reset(); N.adAt = 0; N.mode = mode; N.token = token; N.roomName = name; N.phase = 'room';
    N.timer = setInterval(beat, 2000); if (mode !== 'solo') { BR.enterRoom(token, name); care.enter(); heir.enter(); }
  }
  function create() {
    var me = myInfo(), b = BR.newRoom(me.name); enter('host', b.token, b.name); N.roomCreatedAt = Date.now();
    N.hostId = me.id; N.seats = [Object.assign(me, { on: true, seen: 0 })]; N.joined = true; b.fill(N); N.ai = Math.max(0, Math.min(MAX - 1, N.ai)); changed();
  }
  function solo(ai) { // 籌碼接著上次的
    var me = myInfo(), k = purse(); enter('solo', null, ''); N.hostId = me.id; N.seats = [Object.assign(me, { on: true, seen: 0 })]; N.joined = true;
    N.ai = Math.max(1, Math.min(3, ai)); N.bank = k.bank; N.games = k.games; N.wins = k.wins; return start();
  }
  function whole(v, d) { return typeof v === 'number' && isFinite(v) && v >= 0 ? Math.floor(v) : d; }
  function purse() {
    var s = null, o = null, b = {}; try { s = JSON.parse(localStorage.getItem(SOLO)); o = JSON.parse(localStorage.getItem(OLD)); } catch (e) {}
    if (s && s.bank && typeof s.bank === 'object') { // 換了名字或手機編號也認得：自己的一律記在 me
      ['me', 'ai-0', 'ai-1', 'ai-2'].forEach(function (k) { var x = s.bank[k]; if (x) b[k === 'me' ? myId() : k] = { m: whole(x.m, E.START), a: whole(x.a, 0) }; });
      return { bank: b, games: whole(s.games, 0), wins: whole(s.wins, 0) };
    }
    if (o && typeof o === 'object') { b[myId()] = { m: whole(o.money, E.START), a: 0 }; return { bank: b, games: whole(o.rounds, 0), wins: whole(o.wins, 0) }; } // 舊版的籌碼帶過來
    return { bank: b, games: 0, wins: 0 };
  }
  function join(room) { enter('guest', room.roomId, room.name); N.hostId = room.hostId; N.lastHost = Date.now(); N.onChange(); knock(room.roomId, 0); }
  function knock(token, n) { // 剛訂閱時可能還沒準備好，沒進去就再敲一次
    if (N.token !== token || N.joined || n > 6) return;
    toHost('join', myInfo()); setTimeout(function () { knock(token, n + 1); }, 600);
  }
  function sayClosed() { out = []; post({ id: 'all', type: 'closed', token: N.token }); BR.mqttPublish(BR.topicHallRooms(), { type: 'eleven-closed', roomId: N.token, hostClientId: myId() }, 1); }
  function leave() {
    var m = N.mode; if (!m) return;
    if (m === 'host') { if (!heir.give()) sayClosed(); out = []; forget(ROOM); } else if (m === 'guest') toHost('bye');
    reset(); if (m !== 'solo') BR.leaveRoom();
  }
  /* 網頁關掉重開：盤面記在自己手機（連線 15 分鐘內、單人不限時） */
  function forget(k) { try { localStorage.removeItem(k); } catch (e) {} }
  function save() {
    var s = Object.assign(snap(), { games: N.games, wins: N.wins });
    if (N.mode === 'solo') { s.bank = Object.assign({}, purse().bank, N.bank); s.bank.me = s.bank[myId()]; }
    try { localStorage.setItem(N.mode === 'solo' ? SOLO : ROOM, JSON.stringify(s)); } catch (e) {}
  }
  function saved(isSolo) {
    try {
      var s = JSON.parse(localStorage.getItem(isSolo ? SOLO : ROOM));
      return s && s.id === myId() && s.phase === 'playing' && s.g && s.g.n === s.who.length && Array.isArray(s.g.hands) && s.g.hands.length === s.g.n && (isSolo || Date.now() - s.ts < KEEP) ? s : null;
    } catch (e) { return null; }
  }
  function resume(isSolo) {
    var s = saved(isSolo); if (!s) return false;
    enter(isSolo ? 'solo' : 'host', s.token, s.roomName); N.hostId = myId(); N.joined = true;
    N.epoch = s.epoch || 0; KEPT.concat('games', 'wins').forEach(function (k) { N[k] = s[k]; });
    N.rev = s.rev + 5; N.me = playerOf(myId()); N.seats.forEach(function (x) { x.seen = Date.now(); x.on = true; }); rename(myInfo());
    plan(true); changed(); deal(); if (!isSolo) BR.syncVoiceScope(); return true;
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
      if (n) { if (N.phase === 'playing') plan(); changed(); } else if (N.seats.length > 1 && !out.length) send('all', 'beat', { rev: N.rev }, 0);
    }
  }
  function dropOff() { N.seats = N.seats.filter(function (s) { return s.on; }); N.ai = Math.min(N.ai, MAX - N.seats.length); }

  /* ---------- 房主 ---------- */
  function left() { return N.due ? Math.max(0, N.due - Date.now()) : 0; }
  function pack() {
    return { rev: N.rev, phase: N.phase, round: N.round, name: N.roomName, host: N.hostId, stop: pause.held(), ai: N.ai, ms: left(), rank: N.rank ? 1 : 0, ready: N.ready,
      who: N.who.map(function (w, i) { return { id: w.id, name: w.name, avatar: w.avatar, ai: w.ai ? 1 : 0, off: off(i), a: (N.bank[w.id] || {}).a || 0 }; }),
      seats: N.seats.map(function (s) { return { id: s.id, name: s.name, avatar: s.avatar, on: s.on }; }), g: N.v };
  }
  function changed() {
    if (!boss()) return;
    N.rev++; N.v = N.g && E.view(N.g); N.mine = N.g && N.me >= 0 ? E.secret(N.g, N.me) : null;
    if (N.seats.length > 1) send('all', 'view', full);
    save(); publishAd(); N.onChange();
  }
  function dealTo(s) {
    var i = playerOf(s.id); if (i < 0 || !N.g || N.g.phase !== 'play' || s.id === myId() || !s.on) return;
    send(s.id, 'mine', { r: N.round, k: N.g.hands[i].length, s: E.secret(N.g, i) });
  }
  function deal() { if (N.mode === 'host') N.seats.forEach(dealTo); }
  function setRoom(o) { if (!boss() || N.phase === 'playing') return; N.ai = Math.max(0, Math.min(MAX - N.seats.length, o.ai)); changed(); }
  function mix(a) { for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
  function aiSeats(count) {
    var names = N.seats.map(function (s) { return s.name; });
    return AIS.map(function (a, i) { return { id: 'ai-' + i, name: a[0], avatar: BR.normalizeAvatarId(a[1], 'handsome'), ai: 1 }; }).filter(function (a) { return names.indexOf(a.name) < 0; }).slice(0, count);
  }
  function start() { // 開一桌：抓位置，籌碼從頭算（單人接著上次的）
    if (!boss() || N.phase === 'playing') return false;
    dropOff(); if (N.seats.length + N.ai < 2) { changed(); return false; }
    pause.start(); N.who = mix(N.seats.map(clean).concat(aiSeats(N.ai))); if (N.mode !== 'solo') N.bank = {};
    N.dealer = Math.floor(Math.random() * N.who.length); N.lap = 0; N.phase = 'playing'; newRound(true); BR.syncVoiceScope(); return true;
  }
  /* 下一局：換下一個人當莊。中途進來的補位置（滿了就換掉一個電腦），離開的人拿掉 */
  function newRound(first) {
    if (!first) {
      var old = N.who, d = N.g.dealer, now = Date.now(), k, next = null;
      N.seats = N.seats.filter(function (s) { return s.on || s.id === myId() || now - (s.gone || now) < GONE; });
      N.who = old.filter(function (w) { return w.ai || seatOf(w.id); });
      for (k = 1; k <= old.length && !next; k++) { var w = old[(d + k) % old.length]; if (N.who.indexOf(w) >= 0) next = w; }
      N.seats.forEach(function (s) {
        if (playerOf(s.id) >= 0 || !s.on) return;
        if (N.who.length >= MAX) { var a = N.who.filter(function (x) { return x.ai && x !== next; }).pop(); if (!a) return; N.who.splice(N.who.indexOf(a), 1); }
        N.who.push(clean(s));
      });
      if (N.who.length < 2) N.who = N.who.concat(aiSeats(1)); // 只剩一個人：找個電腦陪他
      N.dealer = Math.max(0, N.who.indexOf(next)); if (N.rank) N.lap = 0;
    }
    N.who.forEach(function (w) { if (!N.bank[w.id]) N.bank[w.id] = { m: E.START, a: 0 }; if (w.ai && N.bank[w.id].m < E.BETS[2]) { N.bank[w.id].m = E.START; N.bank[w.id].a++; } });
    N.me = playerOf(myId()); N.round++; N.rank = false; N.ready = []; N.lap++;
    N.g = E.newGame(N.who.map(function (w) { return N.bank[w.id].m; }), N.dealer);
    N.who.forEach(function (w, i) { if (w.ai) E.bet(N.g, i, E.aiBet(N.g, i)); }); stepped();
  }
  function stop() { if (!boss() || N.phase !== 'playing') return; clearTimeout(N.stepTimer); N.g = null; N.v = null; N.phase = 'room'; N.due = 0; forget(ROOM); changed(); } // 房主結束這一桌
  /* 每動一步之後：算倒數、送出去、排下一步 */
  function stepped() {
    var g = N.g; if (g.phase === 'bet' && E.betsDone(g) && g.money.every(function (m) { return m >= E.BETS[0]; }) && (N.mode !== 'solo' || N.go || g.dealer !== N.me)) E.deal(g);
    N.go = false; if (g.phase === 'over' && !g.paid) { g.paid = true; pay(); }
    N.due = 0; plan(true); changed(); deal();
  }
  function pay() {
    N.who.forEach(function (w, i) { N.bank[w.id].m = N.g.money[i]; }); N.rank = N.lap >= N.who.length;
    if (N.me >= 0) { N.games++; if (N.g.results[N.me].chips > 0) N.wins++; }
  }
  function plan(fresh) {
    clearTimeout(N.stepTimer); if (!boss() || N.phase !== 'playing' || N.lost) return;
    var g = N.g, ply = g.ply, round = N.round, p = g.turn, alone = N.mode === 'solo', ms, run;
    function wait(t) { if (fresh || !N.due) N.due = Date.now() + t; return left(); }
    function timed(t, go) { pause.clock(fresh, t); ms = left() + 600; run = function () { if (pause.expire()) N.stepTimer = setTimeout(function () { if (N.g === g && g.ply === ply && N.round === round && N.phase === 'playing') { plan(); changed(); } }, 1000); else go(); }; }
    if (g.phase === 'bet') {
      if (alone) { N.due = 0; return; } if (pause.stuck(fresh ? 0 : N.due)) { N.due = 0; return; } // 只剩斷線的人還沒押：停住等他
      if (pause.left().length) timed(TURN, betAll); else { N.due = 0; ms = 1500; run = betAll; } // 剩下的都電腦代押：不用等
    }
    else if (g.phase === 'over') { if (alone) { N.due = 0; return; } ms = wait(overMs()); run = function () { newRound(); }; }
    else if (auto(p)) { N.due = 0; ms = g.pend ? 1400 : (g.hands[p].length > 1 || E.isDealer(g) ? 2300 : 1300); run = function () { aiTurn(p); }; }
    else if (alone) { N.due = 0; return; } // 自己跟電腦玩：慢慢想
    else if (pause.stuck(fresh ? 0 : N.due)) { N.due = 0; return; } // 輪到的人斷線：停住等他
    else timed(g.pend ? PEEK : TURN, function () { if (g.pend) E.open(g, p); else E.stand(g, p); stepped(); });
    N.stepTimer = setTimeout(function () { if (N.g === g && g.ply === ply && N.round === round && N.phase === 'playing' && !care.wait()) run(); }, ms);
  }
  function overMs() { return 12000 + N.who.length * 600 + (N.rank ? 5000 : 0); } // 前面幾秒在一家一家算輸贏
  function betAll() { // 時間到：沒押的押 10，沒籌碼的先領
    var g = N.g; N.who.forEach(function (w, i) { fill(i); if (i !== g.dealer && !g.bets[i]) E.bet(g, i, E.BETS[0]); }); N.go = true; stepped();
  }
  function fill(i) { if (!E.refill(N.g, i)) return false; N.bank[N.who[i].id] = { m: E.START, a: N.bank[N.who[i].id].a + 1 }; return true; }
  function aiTurn(p) {
    var g = N.g, w = N.who[p], a = AIS[Number(String(w.id).replace('ai-', ''))];
    if (g.pend) E.open(g, p); else if (E.think(g, p, w.ai && a ? a[2] : 0.4)) E.hit(g, p); else E.stand(g, p); stepped();
  }
  function hostDo(id, type, m) {
    var i = playerOf(id), g = N.g; if (N.phase !== 'playing' || i < 0 || !g || m.r !== N.round) return false;
    if (type === 'ready') {
      if (g.phase !== 'over') return false; if (N.ready.indexOf(id) < 0) N.ready.push(id);
      if (N.who.every(function (w, k) { return w.ai || off(k) || N.ready.indexOf(w.id) >= 0; })) newRound(); else changed(); return true;
    }
    if (type === 'refill') { if (!fill(i)) return false; if (E.betsDone(g)) stepped(); else { plan(); changed(); } return true; }
    if (type === 'go') { if (N.mode !== 'solo' || g.phase !== 'bet') return false; N.go = true; stepped(); return true; } // 單人當莊：按了才發牌
    if (type === 'bet') { if (!E.bet(g, i, m.b)) return false; if (E.betsDone(g)) stepped(); else { plan(); changed(); } return true; }
    if (m.ply !== g.ply || !(type === 'hit' ? E.hit(g, i) : type === 'open' ? E.open(g, i) : type === 'stand' && E.stand(g, i))) return false;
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
        BR.toast(info.name + ' 進來了' + (N.phase === 'playing' && playerOf(id) < 0 ? '，下一局開始玩' : '')); BR.sfx('chat');
      }
      if (came) plan(); changed(); dealTo(s); return;
    }
    if (!s) { if (m.type === 'ping' || m.type === 'sync') send(id, 'again', {}, 0); return; }
    came = m.type !== 'bye' && pause.heard(s); var was = s.on; s.seen = Date.now(); s.on = true;
    if (m.type === 'bye') {
      N.seats = N.seats.filter(function (x) { return x !== s; });
      BR.toast(s.name + ' 離開了' + (N.phase === 'playing' && playerOf(id) >= 0 ? '，這局電腦代打' : '')); if (N.phase === 'playing') plan(); changed(); return;
    }
    if (came) { plan(); changed(); } if (!was) { if (!came) changed(); dealTo(s); }
    if (m.type === 'sync') { send(id, 'view', full); dealTo(s); }
    else if (m.type !== 'ping' && !hostDo(id, m.type, m)) { send(id, 'view', full); dealTo(s); }
  }

  /* ---------- 客人 ---------- */
  function guestMessage(m) {
    if (heir.hear(m)) return;
    if (m.type === 'closed') { BR.toast('房主關閉房間了'); N.onChange('closed'); return; }
    if (m.type === 'full') { BR.toast('房間滿了（最多 ' + MAX + ' 個人）'); N.onChange('closed'); return; }
    var was = care.heard();
    if (m.type === 'again') { N.joined = false; toHost('join', myInfo()); }
    else if (m.type === 'beat') { if (N.joined && (m.rev > N.rev || needMine())) toHost('sync', {}, 0); }
    else if (m.type === 'mine') { if (m.s && card(m.s.a) && card(m.s.c)) { N.got = { r: m.r, k: m.k, s: { a: m.s.a, c: m.s.c } }; fit(); N.onChange(); return; } }
    else if (m.type === 'view' && gotView(m.v)) return;
    if (was) N.onChange();
  }
  function int(x, a, b) { return typeof x === 'number' && x % 1 === 0 && x >= a && x <= b; }
  function card(c) { return int(c, -1, 51); }
  function needMine() { return N.phase === 'playing' && N.v && N.v.phase === 'play' && N.me >= 0 && (!N.mine || (N.v.pend === N.me && N.mine.c < 0)); }
  function fit() { // 暗牌整局都有效；正在咪的那張要跟畫面上的張數對得起來
    var g = N.got, v = N.v; if (!g || !v || g.r !== N.round || N.me < 0 || v.phase === 'bet') { N.mine = null; return; }
    N.mine = { a: g.s.a, c: v.pend === N.me && g.k === v.hands[N.me].length ? g.s.c : -1 };
  }
  function goodGame(g, n) {
    var nums = function (a, lo, hi) { return Array.isArray(a) && a.length === n && a.every(function (x) { return int(x, lo, hi); }); };
    return !!g && g.n === n && n > 1 && n <= MAX && int(g.dealer, 0, n - 1) && int(g.turn, -1, n - 1) && int(g.pend, -1, n - 1) && int(g.left, 0, 52) && nums(g.money, 0, 1e9) && nums(g.bets, 0, 100) && ['bet', 'play', 'over'].indexOf(g.phase) >= 0 && Array.isArray(g.done) &&
      Array.isArray(g.hands) && g.hands.length === n && g.hands.every(function (h) { return Array.isArray(h) && h.length <= 5 && h.every(card); }) &&
      (g.phase !== 'over' || (Array.isArray(g.results) && g.results.length === n && g.results.every(function (r) { return r && int(r.chips, -1e9, 1e9) && int(r.times, -1, 3); })));
  }
  function gotView(v) {
    if (!v || !Array.isArray(v.seats) || !Array.isArray(v.who) || (N.joined && v.rev < N.rev) || (v.phase !== 'room' && !goodGame(v.g, v.who.length))) return false;
    if (!v.seats.some(function (s) { return s && s.id === myId(); })) return false; // 還沒登記好
    N.joined = true; N.rev = v.rev; N.round = v.round; N.roomName = String(v.name || '').slice(0, 16); N.phase = v.phase === 'playing' ? 'playing' : 'room';
    N.seats = v.seats.slice(0, MAX).map(function (s) { return Object.assign(clean(s), { on: !!s.on }); });
    N.who = v.who.slice(0, MAX).map(function (w) { return Object.assign(clean(w), { ai: w.ai ? 1 : 0, off: +w.off || 0, a: whole(w.a, 0) }); });
    N.me = playerOf(myId()); N.ai = Math.max(0, Math.min(5, Math.floor(v.ai) || 0)); N.rank = !!v.rank; N.ready = Array.isArray(v.ready) ? v.ready.slice(0, MAX).map(String) : []; N.due = v.ms > 0 ? Date.now() + Math.min(60000, v.ms) : 0;
    N.v = N.phase === 'room' ? null : v.g; N.sent = 0; pause.read(v.stop); fit(); BR.syncVoiceScope(); N.onChange(); return true;
  }
  /* 我要做的事：房主直接做，客人送給房主。沒送出去回傳 false */
  function act(type, extra) {
    var m = Object.assign({ r: N.round, ply: N.v && N.v.ply }, extra);
    if (boss()) return hostDo(myId(), type, m);
    if (N.sent && Date.now() - N.sent < 2500 && type !== 'open') return true;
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
    if (N.mode !== 'host') toHost('bye'); // 房主可能只是重新整理，等他回來（等不到，客人 25 秒後會回大廳）
  });

  window.ElevenNet = { state: N, rooms: rooms, onRoom: onRoom, create: create, solo: solo, join: join, leave: leave, start: start, stop: stop, setRoom: setRoom, updateMe: updateMe,
    act: act, saved: saved, resume: resume, purse: purse, forget: function () { forget(ROOM); }, left: left, boss: boss,
    off: off, again: function (i) { var w = N.who[i]; return boss() ? (N.bank[w.id] || {}).a || 0 : w.a || 0; },
    isHost: function () { return N.mode === 'host'; },
    onMessage: function (topic, m) {
      if (N.mode === 'host' && topic === BR.topicToHost()) hostMessage(m);
      else if (N.mode === 'guest' && (topic === BR.topicGuest(myId()) || topic === BR.topicGuest('all'))) guestMessage(m);
    },
    onConnect: function () { care.online(); if (N.mode === 'host') { changed(); deal(); } else if (N.mode === 'guest') { if (N.joined) toHost('sync', {}, 0); beat(); } } };
})();
