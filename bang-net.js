/* 砰砰大作戰 bang-net.js — 連線對戰的房間與傳輸（畫面在 bang.js，同步計算在 bang-sync.js；做法和 stairs-net.js 一樣）
   房間、名單、結果走 MQTT；遊戲中的按鍵與狀態走手機直連（WebRTC），連不通就自動改走 MQTT。
   房主是裁判。人不夠用電腦補；有人斷線先由電腦代打，回來再接手。 */
(function () {
  'use strict';
  var E = window.BangEngine, Y = window.BangSync, BR = window.__bangBridge, MAX = 4;
  if (!E || !Y || !BR) return;
  var STALE = 2500;           // 直連這麼久沒聲音，就先改走備用線路
  /* 公共 MQTT 伺服器每條連線每秒最多收 10 則，超過會直接丟掉（實測）。
     所以備用線路每秒只送 6 則，而且房主一則給全部人，不一人一則。 */
  var SLOW = 4;               // 每秒 20 次裡，備用線路隔幾次送一次
  var END = 1500;             // 分出勝負後再看一下爆炸，才跳結果
  var ROBOT = ['阿汪', '小兔', '大熊'];
  var N = { mode: null, phase: '', rooms: {}, links: {}, onChange: function () {}, onRooms: function () {} };
  /* 斷線照顧（app.js 共用）：care 管等待房間和結果畫面，live 管玩到一半（先暫停等人） */
  var care = BR.roomCare(N, { sync: function () { beat(); }, lost: function () { if (N.phase !== 'playing') N.onChange(); }, away: function (s) { BR.toast(s.name + ' 斷線了'); }, woke: function () {} });
  var live = BR.liveCare(N, { game: 'bang', waitAll: false, limit: 5000, end: function () { if (N.mode === 'host') finish(true); else giveUp(); },
    players: function () {
      return N.who.map(function (w, i) { var p = N.host.g.players[i]; return { i: i, name: w.name, seen: N.heard[i] || 0, idle: !p.alive, skip: i === N.me || w.ai || p.ai }; }).filter(function (p) { return !p.skip; });
    },
    out: function (i) { robot(i, true); if (N.host.g.players[i].alive && !N.host.g.over) BR.toast(N.who[i].name + ' 斷線了，電腦先幫他玩'); },
    fresh: function () { var t = Date.now(); N.heard = N.who.map(function () { return t; }); N.seats.forEach(function (s) { s.seen = t; }); },
    tell: function (w) { N.frames++; sendState(Y.hostPacket(N.host), w); } });
  reset();
  function reset() {
    N.mode = null; N.phase = ''; N.token = null; N.roomName = ''; N.hostId = ''; N.seats = []; N.who = []; N.me = -1;
    N.round = 0; N.rev = 0; N.level = 'easy'; N.ai = MAX - 1; N.wins = {}; N.result = null; N.host = null; N.guest = null; N.acc = 0; N.frames = 0; N.endAt = 0; N.took = false;
    N.lastHost = 0; N.gone = false; N.joined = false; N.hiddenAt = 0; N.heard = []; N.selfLost = false; N.aliveAt = 0; care.reset(); live.stop();
  }
  function myId() { return BR.state.clientId; }
  function myInfo() { return { id: myId(), name: String(BR.state.nickname || '家人').slice(0, 10), avatar: BR.state.avatarId }; }
  function cleanInfo(m) {
    return { id: String(m.id || '').slice(0, 60), name: String(m.name || '').trim().slice(0, 10) || '家人',
      avatar: BR.normalizeAvatarId(m.avatar, 'handsome') };
  }
  function cleanWho(m) { var c = cleanInfo(m); if (m.ai) c.ai = Math.max(1, Math.min(3, Math.floor(m.ai) || 1)); return c; }
  function seatOf(id) { return N.seats.filter(function (s) { return s.id === id; })[0]; }
  function playerOf(id) { for (var i = 0; i < N.who.length; i++) if (N.who[i].id === id) return i; return -1; }
  function toHost(type, extra, qos) {
    var m = Object.assign({ game: 'bang', type: type, id: myId() }, extra);
    return BR.mqttPublish(BR.topicToHost(), m, qos);
  }
  function toGuest(id, type, extra, qos) {
    return BR.mqttPublish(BR.topicGuest(id), Object.assign({ game: 'bang', type: type }, extra), qos);
  }
  function toAll(type, extra, qos) { return toGuest('all', type, extra, qos); }
  function aiNow() { return Math.max(0, Math.min(N.ai, MAX - N.seats.length)); } // 真人多了，電腦就自動少
  function guests() { return N.seats.filter(function (s) { return s.id !== myId() && s.on; }); }

  /* ---------- 大廳的房間清單（用自己的訊息種類，舊版會略過） ---------- */
  function onRoom(m) {
    if (m.type === 'bang-closed') { if (N.rooms[m.roomId] && N.rooms[m.roomId].hostId === m.hostClientId) delete N.rooms[m.roomId]; }
    else if (m.type === 'bang-room' && /^[0-9a-f]{20,80}$/.test(m.roomId)) {
      N.rooms[m.roomId] = { roomId: m.roomId, hostId: String(m.hostClientId || ''), name: String(m.name || '').slice(0, 16) || '砰砰房間',
        humans: Math.max(1, Math.min(MAX, Math.floor(m.humans) || 1)), playing: m.status === 'playing', ts: Date.now() };
    }
    N.onRooms();
  }
  function rooms() {
    var now = Date.now();
    Object.keys(N.rooms).forEach(function (k) { if (now - N.rooms[k].ts > 12000) delete N.rooms[k]; });
    return Object.keys(N.rooms).map(function (k) { return N.rooms[k]; }).sort(function (a, b) { return a.playing - b.playing || (a.name < b.name ? -1 : 1); });
  }
  function publishAd() {
    if (N.mode !== 'host') return;
    BR.mqttPublish(BR.topicHallRooms(), { type: 'bang-room', roomId: N.token, hostClientId: myId(), name: N.roomName,
      humans: N.seats.filter(function (s) { return s.on; }).length, status: N.phase === 'playing' ? 'playing' : 'waiting' }, 0);
  }

  /* ---------- 進出房間 ---------- */
  function enter(mode, token, name) {
    reset(); N.mode = mode; N.token = token; N.roomName = name; N.phase = 'room';
    BR.enterRoom(token, name); care.enter();
    BR.loadTurnServers();
    clearInterval(N.timer); N.timer = setInterval(beat, 2000);
  }
  function create(level) {
    var me = myInfo();
    var b = BR.newRoom(me.name); enter('host', b.token, b.name);
    N.hostId = me.id; N.level = E.LEVELS[level] ? level : 'easy'; N.seats = [Object.assign(me, { on: true, seen: 0 })]; N.joined = true;
    b.fill(N); publishAd(); N.onChange();
  }
  function join(room) {
    enter('guest', room.roomId, room.name);
    N.hostId = room.hostId; N.lastHost = Date.now();
    N.onChange(); knock(room.roomId, 0);
  }
  /* 剛訂閱時伺服器可能還沒準備好，第一次的回覆會掉，所以沒進去就很快再敲一次 */
  function knock(token, n) {
    if (N.token !== token || N.joined || n > 5) return;
    sendJoin(); setTimeout(function () { knock(token, n + 1); }, 600);
  }
  function sendJoin() { toHost('join', Object.assign(myInfo(), { fresh: !N.joined })); }
  function leave() {
    if (!N.mode) return;
    if (N.mode === 'host') {
      guests().forEach(function (s) { toGuest(s.id, 'closed'); });
      BR.mqttPublish(BR.topicHallRooms(), { type: 'bang-closed', roomId: N.token, hostClientId: myId() }, 1);
    } else toHost('bye');
    clearInterval(N.timer);
    Object.keys(N.links).forEach(unlink);
    reset(); BR.leaveRoom();
  }
  /* 換人物或名字 */
  function updateMe() {
    if (N.mode === 'guest') sendJoin();
    else if (N.mode === 'host') { Object.assign(N.seats[0], myInfo()); changed(); }
  }

  /* 每 2 秒：報平安、補漏、清掉斷線的人 */
  function beat() {
    var now = Date.now(); care.beat(now);
    if (N.mode === 'guest') {
      if (!N.joined) sendJoin(); else {
        var L = N.links[N.hostId];
        toHost('ping', { rev: N.rev, l: window.RTCPeerConnection ? L ? L.sid : '' : 'no' }, 0);
      }
      if (N.phase !== 'playing' && !N.gone && care.guest(now)) { BR.toast('房主離線了，回到大廳'); N.onChange('closed'); }
    } else if (N.mode === 'host') {
      publishAd();
      var before = N.seats.length + ':' + guests().length;
      if (N.phase !== 'playing') { if (care.host(now) < 0) return; }
      else if (!live.wait()) N.seats.forEach(function (s) { if (s.id !== myId() && s.on && now - s.seen > 15000) s.on = false; }); // 正在等人就先不要劃掉
      if (N.phase !== 'playing') dropOff();
      if (before !== N.seats.length + ':' + guests().length) changed();
      guests().forEach(function (s) { if (N.links[s.id]) link(s.id); });
    }
  }
  function dropOff() {
    N.seats = N.seats.filter(function (s) { if (!s.on) unlink(s.id); return s.on; });
  }

  /* ---------- 房主：名單與開始 ---------- */
  function view() {
    return { rev: N.rev, phase: N.phase, round: N.round, level: N.level, ai: aiNow(), wins: N.wins, name: N.roomName, host: N.hostId, who: N.who, result: N.result,
      seats: N.seats.map(function (s) { return { id: s.id, name: s.name, avatar: s.avatar, on: s.on }; }) };
  }
  function changed() {
    if (N.mode !== 'host') return;
    N.rev++;
    if (guests().length) toAll('view', { v: view() });
    publishAd(); N.onChange();
  }
  function start() {
    if (N.mode !== 'host' || N.phase === 'playing') return false;
    dropOff();
    if (N.seats.length + aiNow() < 2) { changed(); return false; }
    N.who = N.seats.slice(0, MAX).map(function (s) { return { id: s.id, name: s.name, avatar: s.avatar }; });
    var humans = N.who.length, used = N.who.map(function (w) { return w.name; });
    ROBOT.slice(0, aiNow()).forEach(function (n, i) { N.who.push({ id: 'ai-' + i, name: used.indexOf(n) < 0 ? n : '電腦' + n, avatar: 'cat', ai: i + 1 }); });
    N.me = playerOf(myId()); N.round++; N.result = null; N.phase = 'playing'; N.endAt = 0;
    N.host = Y.createHost(N.level, humans, N.who.length); N.acc = 0; N.frames = 0;
    var grace = performance.now() + 3000;                  // 剛開始多給幾秒接上
    N.host.inputs.forEach(function (q) { q.seen = grace; });
    N.heard = N.who.map(function () { return Date.now() + 3000; }); N.lost = ''; N.selfLost = false; live.start(); freshLinks();
    changed(); BR.syncVoiceScope();             // 開始玩：語音只剩同房間
    return true;
  }
  /* 房主改設定，馬上告訴房間裡的人；開始玩以後不能改 */
  function setRoom(o) {
    if (N.mode !== 'host' || N.phase === 'playing') return;
    if ('ai' in o) N.ai = Math.max(0, Math.min(MAX - N.seats.length, Math.floor(o.ai) || 0));
    if (E.LEVELS[o.level]) N.level = o.level;
    changed();
  }
  function hostMessage(m) {
    var id = String(m.id || ''), s = seatOf(id);
    if (id === myId()) { live.heard(); return; }                 // 寄給自己的，證明我聽得見
    if (!id) return;
    if (m.type === 'join') {
      var info = cleanInfo(m);
      if (s) {
        Object.assign(s, info); s.on = true; s.seen = Date.now();
        if (m.fresh && N.links[id] && Date.now() - N.links[id].at > 3000) unlink(id); // 重新整理過的頁面，直連要重接
      }
      else {
        if (N.seats.length >= MAX) { toGuest(id, 'full'); return; }
        N.seats.push(Object.assign(info, { on: true, seen: Date.now() }));
        BR.toast(info.name + ' 加入了' + (N.phase === 'playing' ? '，下一局一起玩' : '')); BR.sfx('chat');
      }
      changed(); link(id);
      return;
    }
    if (!s) { if (m.type === 'ping') toGuest(id, 'again', {}, 0); return; }
    s.seen = Date.now();
    if (m.type === 'gone') { var gi = playerOf(id); if (N.phase === 'playing' && gi >= 0) N.heard[gi] = Date.now() - 2100; unlink(id); return; } // 重新整理或關掉網頁：馬上停下來等
    if (m.type === 'ping') {
      var L = N.links[id];
      if (m.l !== 'no' && (!L || m.l !== L.sid) && !(L && Date.now() - L.at < 1800)) { unlink(id); link(id); } // 邀請掉了，馬上補
      if (!s.on) { s.on = true; changed(); }
      else if (m.rev !== N.rev) toGuest(id, 'view', { v: view() });
      else toGuest(id, 'pong', {}, 0);
    } else if (m.type === 'sig') signal(id, m);
    else if (m.type === 'in') gotInput(id, m);
    else if (m.type === 'bye') {
      var i = playerOf(id);
      if (N.phase === 'playing' && i >= 0) { robot(i, true); s.on = false; }
      else N.seats = N.seats.filter(function (x) { return x !== s; });
      unlink(id); BR.toast(s.name + ' 離開了' + (N.phase === 'playing' && i >= 0 ? '，電腦幫他玩' : '')); changed();
    }
  }
  function gotInput(id, m) {
    var i = playerOf(id), s = seatOf(id);
    if (s) s.seen = Date.now(); if (i >= 0 && m.r === N.round) N.heard[i] = Math.max(N.heard[i] || 0, Date.now());
    if (N.phase === 'playing' && m.r === N.round && i >= 0 && i !== N.me && m.d && Y.hostInput(N.host, i, m.k, m.d, performance.now()) && N.host.g.players[i].ai) robot(i, false);
  }
  function robot(i, on) { E.setAi(N.host.g.players[i], on); }

  /* ---------- 客人 ---------- */
  function guestMessage(m) {
    live.heard(); if (m.type === 'echo') return;
    if (m.type === 'closed') {
      if (N.phase === 'playing') { N.gone = true; giveUp(); } else if (!N.gone) { BR.toast('房主關閉房間了'); N.onChange('closed'); }
      return;
    }
    if (m.type === 'full') { BR.toast('房間滿了（最多 4 個人）'); N.onChange('closed'); return; }
    var was = care.heard(); if (was && N.phase !== 'playing') N.onChange();
    if (m.type === 'again') { N.joined = false; sendJoin(); }
    else if (m.type === 'sig') signal(N.hostId, m);
    else if (m.type === 'st') gotState(m);
    else if (m.type === 'view') gotView(m.v);
  }
  function gotView(v) {
    if (!v || !Array.isArray(v.seats) || !Array.isArray(v.who) || (N.joined && v.rev < N.rev)) return;
    N.joined = true; N.rev = v.rev; N.level = E.LEVELS[v.level] ? v.level : 'easy'; N.ai = Math.max(0, Math.min(MAX - 1, Math.floor(v.ai) || 0)); N.wins = v.wins && typeof v.wins === 'object' ? v.wins : {}; N.roomName = String(v.name || '').slice(0, 16);
    N.seats = v.seats.slice(0, MAX).map(function (s) { return Object.assign(cleanInfo(s), { on: !!s.on }); });
    var fresh = v.round !== N.round;
    if (v.phase === 'playing') {
      if (N.who.length && (fresh || !N.guest)) N.guest = null;
      if (!N.guest) {
        N.round = v.round; N.who = v.who.slice(0, MAX).map(cleanWho); N.me = playerOf(myId()); N.result = null; N.frames = 0;
        if (N.who.length < 2) return;
        N.guest = Y.createGuest(N.who.length, N.me);
      }
      N.phase = 'playing'; N.result = null;
    } else {
      N.round = v.round; N.who = v.who.slice(0, MAX).map(cleanWho); N.me = playerOf(myId());
      N.phase = v.phase === 'over' ? 'over' : 'room';
      N.result = cleanResult(v.result);
      if (N.phase === 'over' && !N.result) N.phase = 'room';
    }
    if (N.phase !== 'playing') live.stop(); else if (fresh) { live.start(); freshLinks(); }
    BR.syncVoiceScope(); N.onChange();
  }
  function gotState(m) {
    if (m.r !== N.round || !N.guest || N.gone) return;      // 房主已經關掉了，晚到的畫面不算
    N.lastHost = Date.now(); live.got(m.w);
    if (Y.guestPacket(N.guest, m.p) && N.phase === 'over' && N.result && N.result.local) { // 只是自己網路斷了一下，回來繼續看
      N.phase = 'playing'; N.result = null; N.onChange();
    }
  }
  /* 房主不見了：這局結束，不算誰贏 */
  function giveUp() {
    if (N.phase !== 'playing' || !N.guest) return;
    N.result = makeResult(N.guest.g, true); N.result.local = true;
    N.phase = 'over'; N.lastHost = Date.now(); live.stop(); N.onChange();
  }

  /* ---------- 結果 ---------- */
  function makeResult(g, aborted) {
    return { aborted: aborted, winner: aborted ? -1 : g.winner,
      rank: g.players.slice().sort(function (a, b) { return (a.rank || 1) - (b.rank || 1) || b.diedAt - a.diedAt; }).map(function (p) { return p.i; }) };
  }
  function cleanResult(r) {
    var n = N.who.length;
    if (!r || !Array.isArray(r.rank) || r.rank.length !== n || !r.rank.every(function (i) { return N.who[i]; })) return null;
    return { aborted: !!r.aborted, winner: N.who[r.winner] ? r.winner : -1, rank: r.rank };
  }
  function finish(aborted) {
    if (N.mode !== 'host' || N.phase !== 'playing') return;
    N.result = makeResult(N.host.g, aborted && !N.host.g.over); N.phase = 'over';
    var w = N.who[N.result.winner]; if (w) N.wins[w.id] = (N.wins[w.id] || 0) + 1;
    live.stop(); N.selfLost = false; dropOff(); changed();
  }

  /* ---------- 每個畫面更新一次 ---------- */
  function sendState(p, w) {                                 // w：為什麼停著（給客人看的字）
    var slow = false, text = JSON.stringify({ type: 'st', r: N.round, p: p, w: w });
    guests().forEach(function (s) {
      var L = N.links[s.id];
      if (!good(L)) slow = true;
      if (L && L.ch && L.ch.readyState === 'open' && L.ch.bufferedAmount < 30000) { try { L.ch.send(text); } catch (e) {} }
    });
    if (slow && (w || N.frames % SLOW === 0)) toAll('st', { r: N.round, p: p, w: w }, 0);
  }
  /* 回傳要播聲音的事件；took＝這次有算到格子（炸彈鍵已經用掉） */
  function frame(dt, keys) {
    var evs = [], now = performance.now(); N.took = false;
    if (N.phase !== 'playing') return evs;
    if (N.mode === 'host') {
      var h = N.host, from = h.tick;
      if (!h.g.over && live.host()) { N.acc = 0; return evs; }
      N.acc += Math.min(0.1, dt);
      while (N.acc >= Y.STEP) { evs = evs.concat(Y.hostStep(h, N.me, keys, now)); N.acc -= Y.STEP; N.took = true; keys = { d: keys.d, d2: keys.d2 }; }
      if (h.g.over) { if (!N.endAt) N.endAt = now + END; else if (now > N.endAt) { finish(false); return evs; } }
      if (Math.floor(h.tick / Y.EVERY) !== Math.floor(from / Y.EVERY)) {  // 每秒送 20 次
        N.frames++;
        sendState(Y.hostPacket(h));
      }
      return evs;
    }
    var u = N.guest, L = N.links[N.hostId], open = good(L), old = u.tick, hold = live.guest(), t = Date.now();
    if (N.phase !== 'playing') return evs;
    u.want = open ? Y.WANT : Y.WANT_SLOW; u.slow = !open; u.used = false;
    Y.guestAdvance(u, hold ? 0 : dt, keys); N.took = u.used;
    if (N.me >= 0 && u.tick !== null && Math.floor(u.tick / Y.EVERY) !== Math.floor((old || 0) / Y.EVERY)) {
      N.frames++;
      var a = Y.guestInput(u); a.r = N.round;
      push(L, open, a, N.frames % SLOW === 0);
    } else if (t - N.aliveAt > (N.me >= 0 ? 250 : 1000)) push(L, open, Object.assign({ r: N.round }, N.me >= 0 ? Y.guestInput(u) : null), N.me >= 0); // 停著的時候也要讓房主知道我在
    evs = Y.takeFresh(u);
    return evs;
  }
  /* 按鍵送給房主：直連好好的就只走直連；直連沒聲音就兩邊都送 */
  function push(L, open, a, slow) {
    N.aliveAt = Date.now(); if (L && L.ch && L.ch.readyState === 'open') { a.type = 'in'; try { L.ch.send(JSON.stringify(a)); } catch (e) {} delete a.type; }
    if (!open && slow) toHost('in', a, 0);
  }

  /* ---------- 手機直連：房主主動接每位客人 ---------- */
  /* 換網路（Wi-Fi 變 4G）時直連會看起來開著、其實已經斷了：要最近真的有聲音才算好的 */
  function good(L) { return !!(L && L.ch && L.ch.readyState === 'open' && Date.now() - (L.seen || 0) < STALE); }
  function freshLinks() { Object.keys(N.links).forEach(function (k) { N.links[k].seen = Date.now() + 1500; }); }
  function unlink(id) {
    var L = N.links[id]; if (!L) return;
    delete N.links[id];
    try { L.pc.close(); } catch (e) {}
  }
  function newLink(id, sid) {
    var L = { sid: sid, at: Date.now(), pc: new RTCPeerConnection({ iceServers: BR.iceServers() }), ch: null, ice: [], ready: false };
    N.links[id] = L;
    L.pc.onicecandidate = function (e) {                     // 集中起來一次送，免得超過每秒上限
      if (!e.candidate) return;
      L.out = (L.out || []).concat(e.candidate.toJSON());
      if (!L.outT) L.outT = setTimeout(function () { var list = L.out; L.out = []; L.outT = 0; if (N.links[id] === L) sendSig(id, L, 'ice', list); }, 400);
    };
    return L;
  }
  function sendSig(id, L, kind, data) {
    var m = { sid: L.sid, kind: kind, data: data };
    if (N.mode === 'host') toGuest(id, 'sig', m); else toHost('sig', m);
  }
  function useChannel(id, L, ch) {
    L.ch = ch; ch.onopen = function () { L.seen = Date.now(); }; if (ch.readyState === 'open') L.seen = Date.now();
    ch.onmessage = function (e) {
      if (N.links[id] === L) L.seen = Date.now();
      if (N.links[id] !== L || typeof e.data !== 'string' || e.data.length > 20000) return;
      var m; try { m = JSON.parse(e.data); } catch (err) { return; }
      if (!m) return;
      if (N.mode === 'host') { if (m.type === 'in') gotInput(id, m); }
      else if (m.type === 'st') gotState(m);
    };
  }
  function link(id) {
    if (!window.RTCPeerConnection || N.mode !== 'host') return;
    var L = N.links[id], now = Date.now(), tries = L ? L.tries : 0;
    if (L) {
      if (L.ch && L.ch.readyState === 'open' && !(N.phase === 'playing' && now - Math.max(L.seen || 0, L.at) > 8000)) { L.tries = 0; return; }
      if (now - L.at < (tries > 4 ? 30000 : 10000)) return;  // 還在接，等一下
      unlink(id);
    }
    try {
      L = newLink(id, Math.random().toString(36).slice(2)); L.tries = (tries || 0) + 1;
      useChannel(id, L, L.pc.createDataChannel('bang', { ordered: false, maxRetransmits: 0 }));
      BR.loadTurnServers().then(function () {               // 先等中繼站資料，直連不通時才有路走
        if (N.links[id] !== L) return;
        try { L.pc.setConfiguration({ iceServers: BR.iceServers() }); } catch (e) {}
        return L.pc.createOffer().then(function (o) { return L.pc.setLocalDescription(o); })
          .then(function () { sendSig(id, L, 'offer', { type: 'offer', sdp: L.pc.localDescription.sdp }); });
      }).catch(function () {});
    } catch (e) {}
  }
  function signal(id, m) {
    var L = N.links[id];
    if (!window.RTCPeerConnection || !m.data) return;
    if (m.kind === 'offer' && N.mode === 'guest') {
      if (L && L.sid === m.sid) return;
      unlink(id);
      try { L = newLink(id, m.sid); } catch (e) { return; }
      var early = N.earlyIce && N.earlyIce.sid === m.sid ? N.earlyIce.list : [];
      L.ice = early; N.earlyIce = null;
      L.pc.ondatachannel = function (e) { useChannel(id, L, e.channel); };
      L.pc.setRemoteDescription(m.data).then(function () { flushIce(L); return L.pc.createAnswer(); })
        .then(function (a) { return L.pc.setLocalDescription(a); })
        .then(function () { sendSig(id, L, 'answer', { type: 'answer', sdp: L.pc.localDescription.sdp }); }).catch(function () {});
      return;
    }
    if (!L || L.sid !== m.sid) {                             // 線路資料比邀請先到，先留著
      if (m.kind === 'ice' && N.mode === 'guest') {
        if (!N.earlyIce || N.earlyIce.sid !== m.sid) N.earlyIce = { sid: m.sid, list: [] };
        N.earlyIce.list = N.earlyIce.list.concat(m.data).slice(0, 40);
      }
      return;
    }
    if (m.kind === 'answer' && N.mode === 'host' && L.pc.signalingState === 'have-local-offer')
      L.pc.setRemoteDescription(m.data).then(function () { flushIce(L); }).catch(function () {});
    else if (m.kind === 'ice') { L.ice = L.ice.concat(m.data).slice(0, 60); if (L.ready) flushIce(L); }
  }
  function flushIce(L) {
    L.ready = true;
    L.ice.splice(0).forEach(function (c) { L.pc.addIceCandidate(c).catch(function () {}); });
  }

  /* ---------- 切到背景、關掉頁面 ---------- */
  document.addEventListener('visibilitychange', function () {
    if (!N.mode) return;
    if (document.hidden) {
      N.hiddenAt = Date.now();
      if (N.mode === 'host') setTimeout(function () { if (document.hidden && N.hiddenAt && Date.now() - N.hiddenAt >= BR.LIVE_END) finish(true); }, BR.LIVE_END + 50);
      return;
    }
    var away = N.hiddenAt ? Date.now() - N.hiddenAt : 0; N.hiddenAt = 0; care.back();
    if (N.mode === 'host') {
      if (away > BR.LIVE_END) finish(true);
      N.seats.forEach(function (s) { s.seen = Date.now(); });
    } else { N.lastHost = Date.now(); beat(); }
  });
  window.addEventListener('pagehide', function (e) {
    if (e.persisted || !N.mode) return;
    if (N.mode === 'host') {
      if (N.phase !== 'playing') return; // 還沒開始：可能只是重新整理，等他回來
      guests().forEach(function (s) { toGuest(s.id, 'closed'); });
      BR.mqttPublish(BR.topicHallRooms(), { type: 'bang-closed', roomId: N.token, hostClientId: myId() }, 1);
    } else toHost(N.phase === 'playing' && N.me >= 0 ? 'gone' : 'bye'); // 玩到一半可能只是重新整理，等他回來
  });

  window.BangNet = {
    MAX: MAX, state: N, rooms: rooms, onRoom: onRoom, create: create, join: join, leave: leave, start: start, stop: function () { finish(true); }, setRoom: setRoom, updateMe: updateMe, aiNow: aiNow, frame: frame,
    active: function () { return !!N.mode; }, isHost: function () { return N.mode === 'host'; },
    game: function () { return N.mode === 'host' ? N.host && N.host.g : N.guest && Y.shown(N.guest); },
    tick: function () { return N.mode === 'host' ? N.host ? N.host.tick : -999 : N.guest && N.guest.tick !== null ? N.guest.tick : -999; },
    onMessage: function (topic, m) {
      if (N.mode === 'host' && topic === BR.topicToHost()) hostMessage(m);
      else if (N.mode === 'guest' && (topic === BR.topicGuest(myId()) || topic === BR.topicGuest('all'))) guestMessage(m);
    },
    onConnect: function () { care.online(); if (N.mode === 'host') { publishAd(); changed(); } else if (N.mode === 'guest') { if (N.joined) beat(); else sendJoin(); } },
    linked: function (id) { var L = N.links[id]; return !!(L && L.ch && L.ch.readyState === 'open'); }
  };
})();
