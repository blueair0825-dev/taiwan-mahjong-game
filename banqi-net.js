/* 暗棋 banqi-net.js — 連線對戰的房間（畫面在 banqi.js，規則在 banqi-engine.js）
   房主是裁判：傳給別人的畫面裡，沒翻開的棋都只寫「還沒翻」。
   房主不見時別人要能接手（app.js 的 roomHeir），所以會附整局備份 b，裡面有沒翻開的棋，畫面上絕對不能顯示。
   一步一步下，走 MQTT 就夠快。前兩個人下棋，其他人觀戰，結束後可以換人。 */
(function () {
  'use strict';
  var E = window.BanqiEngine, BR = window.__banqiBridge;
  if (!E || !BR) return;
  var SAVE = 'catmj-banqi-room', KEEP = 15 * 60000, MAX = 8;
  var N = { mode: null, rooms: {}, onChange: function () {}, onRooms: function () {} };
  /* 斷線照顧（app.js 的 roomCare，各遊戲共用）：一步一步下、沒有倒數，說清楚是誰斷線就好 */
  var care = BR.roomCare(N, { sync: function () { toHost('sync', {}, 0); }, lost: function () { N.onChange(); }, away: function (s) { if (N.phase === 'playing') BR.toast(s.name + ' 斷線了'); }, woke: function () {} });
  /* 換房主（app.js 的 roomHeir，各遊戲共用）：這裡只管備份什麼、接手後從哪裡繼續 */
  var heir = BR.roomHeir(N, { game: 'banqi', care: care, snap: snap, take: take, down: down, hold: hold, sync: function () { toHost('sync', {}, 0); }, leave: function () { N.onChange('leave'); } });
  function snap() { return { ts: Date.now(), id: myId(), token: N.token, roomName: N.roomName, seats: N.seats, who: N.who, round: N.round, rev: N.rev, epoch: N.epoch, wins: N.wins, g: N.g, phase: N.phase }; }
  var KEPT = ['seats', 'who', 'round', 'wins', 'g', 'phase'];
  function take(s) {
    KEPT.forEach(function (k) { N[k] = s[k]; }); N.g = N.g && E.plain(N.g); N.rev = s.rev + 5; N.me = playerOf(myId()); N.sent = 0;
    if (N.phase !== 'playing') { dropOff(); changed(); return; }
    var out = N.who.findIndex(function (w) { return !seatOf(w.id); }); if (out >= 0) gone(out); else changed(); // 舊房主是自己按離開的
  }
  function down() { N.g = null; N.rev = 0; N.sent = 0; forget(); N.onChange(); knock(N.token, 0); }
  /* 下棋的人自己離開：算他輸。對方本來就斷線了，是等不下去才走的，這局不算 */
  function gone(i) { if (online(1 - i)) E.resign(N.g, i, 'left'); else N.g.over = { winner: -1, why: 'abort' }; afterMove(); }
  /* 沒有電腦代打：輪到的人斷線，大家就停下來等 */
  function hold() {
    var v = N.v, w = N.phase === 'playing' && v && !v.over && N.who[v.turn]; if (!w || online(v.turn)) return null;
    return { title: w.name + ' 斷線了，等他回來…', more: N.me >= 0 || N.mode === 'host' ? { text: '不等了，這局不算', go: function () { act('abort'); } } : null };
  }
  reset();
  function reset() {
    N.mode = null; N.phase = ''; N.token = null; N.roomName = ''; N.hostId = ''; N.seats = []; N.who = []; N.me = -1;
    N.round = 0; N.rev = 0; N.wins = {}; N.g = null; N.v = null; N.lastHost = 0; N.joined = false; N.sent = 0; care.reset(); heir.reset();
  }
  function myId() { return BR.state.clientId; }
  function clean(m) {
    return { id: String(m.id || '').slice(0, 60), name: String(m.name || '').trim().slice(0, 10) || '家人', avatar: BR.normalizeAvatarId(m.avatar, 'handsome') };
  }
  function myInfo() { return clean({ id: myId(), name: BR.state.nickname, avatar: BR.state.avatarId }); }
  function seatOf(id) { return N.seats.filter(function (s) { return s.id === id; })[0]; }
  function playerOf(id) { return N.who[0] && N.who[0].id === id ? 0 : N.who[1] && N.who[1].id === id ? 1 : -1; }
  function online(i) { var s = N.who[i] && seatOf(N.who[i].id); return !!(s && s.on); }
  function toHost(type, extra, qos) { return BR.mqttPublish(BR.topicToHost(), heir.stamp(Object.assign({ game: 'banqi', type: type, id: myId() }, extra)), qos); }
  function toGuest(id, type, extra, qos) { return BR.mqttPublish(BR.topicGuest(id), heir.stamp(Object.assign({ game: 'banqi', type: type }, extra)), qos); }
  function full() { return { v: pack(), b: snap() }; } // 畫面＋整局備份

  /* ---------- 大廳的房間清單（自己的訊息種類，舊版會略過） ---------- */
  function onRoom(m) {
    if (m.type === 'banqi-closed') { if (N.rooms[m.roomId] && N.rooms[m.roomId].hostId === m.hostClientId) delete N.rooms[m.roomId]; }
    else if (m.type === 'banqi-room' && /^[0-9a-f]{20,80}$/.test(m.roomId))
      N.rooms[m.roomId] = { roomId: m.roomId, hostId: String(m.hostClientId || ''), name: String(m.name || '').slice(0, 16) || '暗棋房間',
        humans: Math.max(1, Math.min(MAX, Math.floor(m.humans) || 1)), playing: m.status === 'playing', ts: Date.now() };
    N.onRooms();
  }
  function rooms() {
    var now = Date.now();
    Object.keys(N.rooms).forEach(function (k) { if (now - N.rooms[k].ts > 12000) delete N.rooms[k]; });
    return Object.keys(N.rooms).map(function (k) { return N.rooms[k]; }).sort(function (a, b) { return a.playing - b.playing || (a.name < b.name ? -1 : 1); });
  }
  function publishAd() {
    if (N.mode === 'host') BR.mqttPublish(BR.topicHallRooms(), { type: 'banqi-room', roomId: N.token, hostClientId: myId(), hostName: (seatOf(myId()) || {}).name || BR.state.nickname || '', createdAt: N.roomCreatedAt || 0, name: N.roomName,
      humans: N.seats.filter(function (s) { return s.on; }).length, status: N.phase === 'playing' ? 'playing' : 'waiting' }, 0);
  }

  /* ---------- 進出房間 ---------- */
  function enter(mode, token, name) {
    reset(); N.mode = mode; N.token = token; N.roomName = name; N.phase = 'room';
    clearInterval(N.timer); N.timer = setInterval(beat, 2000);
    BR.enterRoom(token, name); care.enter(); heir.enter();
  }
  function create() {
    var me = myInfo();
    var b = BR.newRoom(me.name); enter('host', b.token, b.name); N.roomCreatedAt = Date.now();
    N.hostId = me.id; N.seats = [Object.assign(me, { on: true, seen: 0 })]; N.joined = true;
    b.fill(N); changed();
  }
  function join(room) {
    enter('guest', room.roomId, room.name);
    N.hostId = room.hostId; N.lastHost = Date.now();
    N.onChange(); knock(room.roomId, 0);
  }
  // 剛訂閱時伺服器可能還沒準備好，沒進去就再敲一次門
  function knock(token, n) {
    if (N.token !== token || N.joined || n > 6) return;
    toHost('join', myInfo()); setTimeout(function () { knock(token, n + 1); }, 600);
  }
  function sayClosed() {
    toGuest('all', 'closed');
    BR.mqttPublish(BR.topicHallRooms(), { type: 'banqi-closed', roomId: N.token, hostClientId: myId() }, 1);
  }
  function leave() {
    if (!N.mode) return;
    if (N.mode === 'host') { if (!heir.give()) sayClosed(); forget(); } else toHost('bye');
    clearInterval(N.timer); reset(); BR.leaveRoom();
  }
  /* 房主的手機把網頁關掉重開：盤面記在自己手機，15 分鐘內可以回來接著下 */
  function forget() { try { localStorage.removeItem(SAVE); } catch (e) {} }
  function save() {
    try { localStorage.setItem(SAVE, JSON.stringify(snap())); } catch (e) {}
  }
  function saved() {
    try {
      var s = JSON.parse(localStorage.getItem(SAVE));
      return s && s.id === myId() && s.phase === 'playing' && s.g && s.g.board.length === 32 && Date.now() - s.ts < KEEP ? s : null;
    } catch (e) { return null; }
  }
  function resume() {
    var s = saved(); if (!s) return false;
    enter('host', s.token, s.roomName);
    N.hostId = myId(); N.joined = true; N.epoch = s.epoch || 0;
    KEPT.forEach(function (k) { N[k] = s[k]; });
    N.g = E.plain(N.g); N.rev = s.rev + 5; N.me = playerOf(myId());
    N.seats.forEach(function (x) { x.seen = Date.now(); x.on = true; });
    changed(); BR.syncVoiceScope(); return true;
  }
  function updateMe() {
    if (N.mode === 'guest') toHost('join', myInfo());
    else if (N.mode === 'host') { rename(myInfo()); changed(); }
  }
  function rename(info) {
    Object.assign(seatOf(info.id), info);
    N.who.forEach(function (w) { if (w.id === info.id) Object.assign(w, info); });
  }

  /* 每 2 秒：報平安、補漏、看誰斷線 */
  function beat() {
    var now = Date.now(); care.beat(now);
    if (N.mode === 'guest') {
      toHost(N.joined ? 'ping' : 'join', N.joined ? { rev: N.rev } : myInfo(), 0);
      if (care.guest(now) && N.phase !== 'playing' && !heir.can()) { BR.toast('房主離線了，回到大廳'); N.onChange('closed'); }
    } else if (N.mode === 'host') {
      publishAd();
      var n = care.host(now); if (n < 0) return;
      if (N.phase !== 'playing' && N.seats.some(function (s) { return !s.on; })) { dropOff(); n++; }
      if (n) changed();
    }
  }
  function dropOff() { N.seats = N.seats.filter(function (s) { return s.on; }); }

  /* ---------- 房主 ---------- */
  function pack() {
    return { rev: N.rev, phase: N.phase, round: N.round, name: N.roomName, host: N.hostId, wins: N.wins, who: N.who,
      seats: N.seats.map(function (s) { return { id: s.id, name: s.name, avatar: s.avatar, on: s.on }; }), g: N.v };
  }
  function changed() {
    if (N.mode !== 'host') return;
    N.rev++; N.v = N.g && E.view(N.g);
    if (N.seats.length > 1) toGuest('all', 'view', full());
    save(); publishAd(); N.onChange();
  }
  function start() {
    if (N.mode !== 'host' || N.phase === 'playing') return false;
    dropOff();
    if (N.seats.length < 2) { changed(); return false; }
    N.who = N.seats.slice(0, 2).map(clean); N.me = playerOf(myId());
    N.round++; N.g = E.newGame(N.round % 2); N.phase = 'playing';
    changed(); BR.syncVoiceScope(); return true;
  }
  function afterMove() {
    if (N.g.over && N.phase === 'playing') {
      N.phase = 'over';
      var w = N.who[N.g.over.winner]; if (w) N.wins[w.id] = (N.wins[w.id] || 0) + 1;
    }
    changed();
  }
  function hostDo(id, type, m) {
    var i = playerOf(id);
    if (type === 'back') { // 我先看：排到最後面，讓後面的人上場
      var s = seatOf(id);
      if (N.phase === 'playing' || !s || N.seats.length < 3) return false;
      N.seats = N.seats.filter(function (x) { return x !== s; }).concat(s); changed(); return true;
    }
    if (N.phase !== 'playing') return false;
    if (type === 'move') { if (i < 0 || m.r !== N.round || m.ply !== N.g.ply || !E.play(N.g, i, m.m)) return false; }
    else if (type === 'resign') { if (i < 0) return false; E.resign(N.g, i); }
    else if (type === 'abort') { // 對方斷線不等了：不算輸贏
      if (!(i >= 0 || id === N.hostId) || (online(0) && online(1))) return false;
      N.g.over = { winner: -1, why: 'abort' };
    } else return false;
    afterMove(); return true;
  }
  function hostMessage(m) {
    if (heir.hostHear(m)) return;
    var id = String(m.id || ''), s = seatOf(id);
    if (!id || id === myId()) return;
    if (m.type === 'join') {
      var info = clean(m);
      if (s) { rename(info); s.on = true; s.seen = Date.now(); }
      else {
        if (N.seats.length >= MAX) { toGuest(id, 'full'); return; }
        N.seats.push(Object.assign(info, { on: true, seen: Date.now() }));
        BR.toast(info.name + ' 進來了' + (N.phase === 'playing' ? '，先觀戰' : '')); BR.sfx('chat');
      }
      changed(); return;
    }
    if (!s) { if (m.type === 'ping') toGuest(id, 'again', {}, 0); return; }
    s.seen = Date.now();
    var back = !s.on; s.on = true;
    if (m.type === 'bye') {
      var i = playerOf(id);
      N.seats = N.seats.filter(function (x) { return x !== s; });
      BR.toast(s.name + ' 離開了');
      if (N.phase === 'playing' && i >= 0) gone(i); else changed();
      return;
    }
    if (m.type !== 'ping') { if (!hostDo(id, m.type, m)) toGuest(id, 'view', full()); return; }
    if (back) changed();
    else if (m.rev !== N.rev) toGuest(id, 'view', full());
    else toGuest(id, 'pong', {}, 0);
  }

  /* ---------- 客人 ---------- */
  function guestMessage(m) {
    if (heir.hear(m)) return;
    if (m.type === 'closed') { BR.toast('房主關閉房間了'); N.onChange('closed'); return; }
    if (m.type === 'full') { BR.toast('房間滿了（最多 ' + MAX + ' 個人）'); N.onChange('closed'); return; }
    var was = care.heard();
    if (m.type === 'again') { N.joined = false; toHost('join', myInfo()); }
    else if (m.type === 'view' && gotView(m.v)) return;
    if (was) N.onChange();
  }
  function goodGame(g) {
    return !!g && Array.isArray(g.cells) && g.cells.length === 32 && g.cells.every(function (p) { return p >= 0 && p <= 15 && p % 1 === 0; }) &&
      Array.isArray(g.dead) && g.dead.every(function (p) { return E.NAMES[p]; }) && (!g.colors || g.colors[0] + g.colors[1] === 1);
  }
  function gotView(v) {
    if (!v || !Array.isArray(v.seats) || !Array.isArray(v.who) || (N.joined && v.rev < N.rev) || (v.phase !== 'room' && !goodGame(v.g))) return false;
    // 名單裡沒有我（還沒登記好）：先不算進房間
    if (!v.seats.some(function (s) { return s && s.id === myId(); })) return false;
    N.joined = true; N.rev = v.rev; N.round = v.round; N.roomName = String(v.name || '').slice(0, 16);
    N.phase = v.phase === 'playing' || v.phase === 'over' ? v.phase : 'room';
    N.seats = v.seats.slice(0, MAX).map(function (s) { return Object.assign(clean(s), { on: !!s.on }); });
    N.who = v.who.slice(0, 2).map(clean); N.me = playerOf(myId()); N.wins = v.wins || {}; N.v = v.g || null; N.sent = 0;
    BR.syncVoiceScope(); N.onChange(); return true;
  }
  /* 我要做的動作：房主直接做，客人送給房主。沒連上就回傳 false */
  function act(type, extra) {
    if (N.mode === 'host') return hostDo(myId(), type, Object.assign({ r: N.round, ply: N.g && N.g.ply }, extra));
    if (N.sent && Date.now() - N.sent < 3000) return true; // 剛送出，等房主回覆
    if (!toHost(type, Object.assign({ r: N.round, ply: N.v && N.v.ply }, extra))) { BR.toast('連線中，等一下再試'); return false; }
    if (type === 'move') N.sent = Date.now();
    return true;
  }

  document.addEventListener('visibilitychange', function () {
    if (!N.mode || document.hidden) return;
    care.back(); beat();
  });
  window.addEventListener('pagehide', function (e) {
    if (e.persisted || !N.mode || N.phase === 'playing') return; // 下到一半可能只是重新整理，等他回來
    if (N.mode !== 'host') toHost('bye'); // 房主可能只是重新整理，等他回來（等不到，客人 25 秒後會回大廳）
  });

  window.BanqiNet = { state: N, rooms: rooms, onRoom: onRoom, create: create, join: join, leave: leave, start: start, updateMe: updateMe,
    act: act, saved: saved, resume: resume, forget: forget, online: online,
    isHost: function () { return N.mode === 'host'; },
    onMessage: function (topic, m) {
      if (N.mode === 'host' && topic === BR.topicToHost()) hostMessage(m);
      else if (N.mode === 'guest' && (topic === BR.topicGuest(myId()) || topic === BR.topicGuest('all'))) guestMessage(m);
    },
    onConnect: function () { care.online(); if (N.mode === 'host') changed(); else if (N.mode === 'guest') beat(); } };
})();
