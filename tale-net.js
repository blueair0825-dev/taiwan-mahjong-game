/* 妙語說書人 tale-net.js — 房間、發牌、倒數、斷線、錄音傳送（畫面在 tale.js，規則在 tale-engine.js，錄音在 tale-rec.js）
   房主是裁判：手牌只送給本人，哪張圖是誰的投完票才公布。傳的都是圖的號碼，不傳圖。
   錄音分段經房主轉給大家，只放在記憶體，換下一輪就丟掉，不存手機也不上雲端。
   公開連線一條每秒最多約 10 則：房主送出去的都排隊，隔 SEND 毫秒一則，錄音排在最後。 */
(function () {
  'use strict';
  var E = window.TaleEngine, BR = window.__taleBridge;
  if (!E || !BR) return;
  var ROOM = 'catmj-tale-room', KEEP = 15 * 60000, MAX = E.MAX, SEND = 170, SKIP = 3000, GRACE = 16000, REST = 8000, RETRY = 1500;
  var N = { mode: null, rooms: {}, onChange: function () {}, onRooms: function () {} }, out = [], outTimer = null;
  /* 斷線照顧（app.js 的 roomCare，各遊戲共用）：這裡只決定收到通知後怎麼辦 */
  var care = BR.roomCare(N, { sync: function () { toHost('sync', {}, 0); },
    lost: function (who) { if (boss() && N.phase === 'playing') { if (who) rest(Date.now()); else { goOn(); return; } } else if (who && N.mode === 'guest' && N.phase === 'playing') rest(Date.now()); /* 等房主的時候，自己的倒數也停住 */ N.onChange(); },
    away: function (s) { if (N.phase === 'playing') pause.away(s, playerOf(s.id) >= 0 ? '，只差他的時候會停下來等' : ''); }, woke: function (last) { if (boss() && N.phase === 'playing') { rest(last); goOn(); } } });
  /* 換房主（app.js 的 roomHeir，各遊戲共用）：這裡只管備份什麼、接手後從哪裡繼續。備份 b 有大家的手牌，畫面上絕對不能顯示 */
  var heir = BR.roomHeir(N, { game: 'tale', care: care, snap: snap, take: take, down: down, sync: function () { toHost('sync', {}, 0); }, leave: function () { N.onChange('leave'); }, hold: function () { return pause.box(); } });
  /* 斷線就停住等他（app.js 的 roomPause，共用）：說書人斷線就停；出圖、投票時大家照做，只剩他才停 */
  var pause = BR.roomPause(N, { text: '跳過他', due: function () { return N.graced && N.graceTo ? N.graceTo.at : N.due; }, go: function () { plan(true); changed(); }, step: function () {
    var g = N.g, p = g ? g.phase : ''; if (N.phase !== 'playing' || (p !== 'tell' && p !== 'play' && p !== 'vote')) return null;
    return { key: N.game + '/' + g.ply, full: E.seconds(g.time, p) * 1000, ids: N.who.filter(function (_, i) { return !E.done(g, i); }).map(function (w) { return w.id; }) };
  } });
  var KEPT = ['seats', 'who', 'time', 'game', 'g', 'phase', 'pause'];
  function snap() { return { ts: Date.now(), id: myId(), token: N.token, roomName: N.roomName, seats: N.seats, who: N.who, time: N.time, game: N.game, rev: N.rev, epoch: N.epoch, g: N.g, phase: N.phase, pause: N.pause, clip: meta() }; }
  function meta() { return N.clip ? { k: N.clip.k, n: N.clip.n, t: N.clip.t } : null; }
  function take(s) {
    var l = N.due ? N.due - Date.now() : N.hold, want = N.want, up = N.up, c = s.clip, sec; out = []; N.want = null; clearTimeout(N.wantTimer);
    KEPT.forEach(function (k) { N[k] = s[k]; }); N.rev = s.rev + 5; N.me = playerOf(myId()); N.told = {}; N.redo = []; N.talk = 0; N.graced = false; N.graceTo = null; N.hold = N.due = 0; N.adAt = 0;
    if (N.clip && (!c || N.clip.k !== c.k)) dropClip();
    if (c && N.g) { if (!N.clip) N.clip = { k: c.k, n: c.n, t: c.t, parts: [], at: Date.now() }; N.clip.from = (N.who[N.g.st] || {}).id; N.clip.any = 1; N.clip.asked = 0; }
    if (N.phase !== 'playing') { dropOff(); changed(); return; }
    pause.carry(l); sec = E.seconds(N.g.time, N.g.phase); N.due = sec ? Date.now() + (l > 0 ? Math.max(REST, l) : sec * 1000) : 0; changed(); deal();
    if (want && hostDo(myId(), want.type, want.m)) { if (want.type === 'tell' && up && N.clip && N.clip.k === up.k) fillClip(up); } plan(); changed();
  }
  /* 我不是房主了。斷網時自己出的圖、投的票記下來，回到房間後再送一次；新房主那邊已經過了那一步就不算（說書人斷線本來就會跳過，不用補） */
  function down() {
    var g = N.g, i = N.me, l = [], n; clearTimeout(N.stepTimer); out = []; N.redo = []; N.want = null; N.up = null;
    if (g && i >= 0 && i !== g.st && N.phase === 'playing' && g.phase !== 'tell') {
      n = { play: 0, vote: 1, show: 2 }[g.phase]; g.plays[i].forEach(function (x) { l.push({ ply: g.ply - n, type: 'play', c: x }); }); if (g.votes[i] >= 0) l.push({ ply: g.ply - n + 1, type: 'vote', c: g.table[g.votes[i]].c }); // 桌上的順序兩邊可能不一樣，記圖號才準
      l.forEach(function (x) { x.r = N.game; }); N.redo = l;
    }
    N.g = N.mine = null; N.rev = 0; N.due = N.hold = 0; forget(); N.onChange(); knock(N.token, 0);
  }
  function redo() {
    if (N.mode !== 'guest' || !N.redo.length || N.want || N.phase !== 'playing' || !N.v || !fresh()) return; var v = N.v, x;
    N.redo = N.redo.filter(function (y) { return y.r === N.game && y.ply >= v.ply; }); x = N.redo[0]; if (!x || x.ply !== v.ply) return; N.redo.shift();
    if (x.type === 'play') { if (v.phase === 'play' && N.mine.hand.indexOf(x.c) >= 0) act('play', { c: x.c }); }
    else if (v.phase === 'vote' && N.mine.vote < 0 && v.table.indexOf(x.c) >= 0) act('vote', { k: v.table.indexOf(x.c) });
  }
  function fillClip(up) { N.clip.parts = up.parts.slice(); up.parts.forEach(function (_, i) { sendPart('all', i); }); ready(); }
  reset();
  function read(k, d) { try { var v = JSON.parse(localStorage.getItem(k)); return v && typeof v === 'object' ? v : d; } catch (e) { return d; } }
  function write(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function reset() {
    clearTimeout(N.stepTimer); clearInterval(N.timer); clearTimeout(N.wantTimer); out = []; dropClip();
    N.mode = null; N.phase = ''; N.token = null; N.roomName = ''; N.hostId = ''; N.seats = []; N.who = []; N.me = -1; N.time = 'normal';
    N.game = 0; N.rev = 0; N.g = null; N.v = null; N.mine = null; N.told = {}; N.due = 0; N.lastHost = 0; N.joined = false; N.hold = 0; care.reset(); heir.reset(); pause.reset(); N.want = null; N.redo = []; N.talk = 0; N.myTalk = 0; N.graced = false; N.up = null;
  }
  function boss() { return N.mode === 'host'; }
  function myId() { return BR.state.clientId; }
  function clean(m) { return { id: String(m.id || '').slice(0, 60), name: String(m.name || '').trim().slice(0, 10) || '家人', avatar: BR.normalizeAvatarId(m.avatar, 'handsome') }; }
  function myInfo() { return clean({ id: myId(), name: BR.state.nickname, avatar: BR.state.avatarId }); }
  function seatOf(id) { return N.seats.filter(function (s) { return s.id === id; })[0]; }
  function playerOf(id) { for (var i = 0; i < N.who.length; i++) if (N.who[i].id === id) return i; return -1; }
  function off(i) { var w = N.who[i]; return !w ? 0 : boss() ? pause.off(w.id) : +w.off || 0; } // 0 在、1 不等他了（離開，或房主說不等了）、2 斷線了等他
  function toHost(type, extra, qos) { return BR.mqttPublish(BR.topicToHost(), heir.stamp(Object.assign({ game: 'tale', type: type, id: myId() }, extra)), qos); }
  function send(id, type, extra, qos) {
    if (!boss()) return;
    var m = { id: id, type: type, extra: extra, qos: qos, token: N.token }, k = out.length;
    if (type === 'view' || type === 'mine') for (var j = 0; j < k; j++) if (out[j].id === id && out[j].type === type) { out[j] = m; return; } // 還沒送的換成最新的，位置不變，才不會一直排到後面
    if (type !== 'part') while (k > 0 && out[k - 1].type === 'part') k--; // 畫面先送，錄音排後面
    out.splice(k, 0, m); if (!outTimer) pump();
  }
  function pump() { var m = out.shift(); if (!m) { outTimer = null; return; } post(m); outTimer = setTimeout(pump, SEND); }
  function post(m) { if (m.token === N.token) BR.mqttPublish(BR.topicGuest(m.id), heir.stamp(Object.assign({ game: 'tale', type: m.type }, typeof m.extra === 'function' ? m.extra() : m.extra)), m.qos); }

  /* ---------- 大廳的房間清單 ---------- */
  function onRoom(m) {
    if (m.type === 'tale-closed') { if (N.rooms[m.roomId] && N.rooms[m.roomId].hostId === m.hostClientId) delete N.rooms[m.roomId]; }
    else if (m.type === 'tale-room' && /^[0-9a-f]{20,80}$/.test(m.roomId))
      N.rooms[m.roomId] = { roomId: m.roomId, hostId: String(m.hostClientId || ''), name: String(m.name || '').slice(0, 16) || '說書人房間',
        humans: Math.max(1, Math.min(MAX, Math.floor(m.humans) || 1)), playing: m.status === 'playing', ts: Date.now() };
    N.onRooms();
  }
  function rooms() {
    var now = Date.now(); Object.keys(N.rooms).forEach(function (k) { if (now - N.rooms[k].ts > 12000) delete N.rooms[k]; });
    return Object.keys(N.rooms).map(function (k) { return N.rooms[k]; }).sort(function (a, b) { return a.playing - b.playing || (a.name < b.name ? -1 : 1); });
  }
  function publishAd() {
    var now = Date.now(); if (!boss() || now - (N.adAt || 0) < 1500) return; N.adAt = now;
    BR.mqttPublish(BR.topicHallRooms(), { type: 'tale-room', roomId: N.token, hostClientId: myId(), name: N.roomName, humans: N.seats.filter(function (s) { return s.on; }).length, status: N.phase === 'playing' ? 'playing' : 'waiting' }, 0);
  }

  /* ---------- 進出 ---------- */
  function enter(mode, token, name) { reset(); N.adAt = 0; N.mode = mode; N.token = token; N.roomName = name; N.phase = 'room'; N.timer = setInterval(beat, 2000); BR.enterRoom(token, name); care.enter(); heir.enter(); }
  function create() {
    var me = myInfo(); var b = BR.newRoom(me.name); enter('host', b.token, b.name);
    N.hostId = me.id; N.seats = [Object.assign(me, { on: true, seen: 0 })]; N.joined = true; b.fill(N); changed();
  }
  function join(room) { enter('guest', room.roomId, room.name); N.hostId = room.hostId; N.lastHost = Date.now(); N.onChange(); knock(room.roomId, 0); }
  function knock(token, n) { if (N.token !== token || N.joined || n > 6) return; toHost('join', myInfo()); setTimeout(function () { knock(token, n + 1); }, 600); }
  function sayClosed() { out = []; post({ id: 'all', type: 'closed', token: N.token }); BR.mqttPublish(BR.topicHallRooms(), { type: 'tale-closed', roomId: N.token, hostClientId: myId() }, 1); }
  function leave() { if (!N.mode) return; if (boss()) { if (!heir.give()) sayClosed(); forget(); } else toHost('bye'); reset(); BR.leaveRoom(); }
  function forget() { try { localStorage.removeItem(ROOM); } catch (e) {} }
  function save() { write(ROOM, snap()); }
  function saved() { var s = read(ROOM, null); return s && s.id === myId() && s.phase === 'playing' && s.g && Array.isArray(s.who) && s.g.n === s.who.length && Date.now() - s.ts < KEEP ? s : null; }
  function resume() {
    var s = saved(); if (!s) return false; enter('host', s.token, s.roomName); N.hostId = myId(); N.joined = true;
    KEPT.forEach(function (k) { N[k] = s[k]; }); N.epoch = s.epoch || 0;
    N.rev = s.rev + 5; N.me = playerOf(myId()); N.seats.forEach(function (x) { x.seen = Date.now(); x.on = true; }); step(); BR.syncVoiceScope(); return true;
  }
  function updateMe() { if (N.mode === 'guest') toHost('join', myInfo()); else if (boss()) { rename(myInfo()); changed(); } }
  function rename(info) { Object.assign(seatOf(info.id), info); N.who.forEach(function (w) { if (w.id === info.id) Object.assign(w, info); }); }
  /* 房主斷線時倒數先停，不跳過說書人、不幫人出圖；連回來接著倒數，至少給 REST 秒 */
  function rest(at) { if (N.due) N.hold = Math.max(1, N.due - at); N.due = 0; clearTimeout(N.stepTimer); }
  function goOn() { N.due = N.hold ? Date.now() + Math.max(REST, N.hold) : 0; N.hold = 0; N.graceTo = null; plan(); changed(); }
  function beat() { // 每 2 秒：報平安、補漏、看誰斷線
    var now = Date.now(); care.beat(now); askParts();
    if (N.mode === 'guest') {
      toHost(N.joined ? 'ping' : 'join', N.joined ? { talk: N.myTalk, ply: N.v ? N.v.ply : -1 } : myInfo(), 0);
      if (N.joined && !fresh()) toHost('sync', {}, 0);
      if (care.guest(now) && N.phase !== 'playing' && !heir.can()) { BR.toast('房主離線了，回到大廳'); N.onChange('closed'); }
    } else if (boss()) {
      publishAd(); var n = care.host(now); if (n < 0) return; // 是我自己斷線：不要當成大家都斷線
      if (N.phase !== 'playing' && N.seats.some(function (s) { return !s.on; })) { dropOff(); n++; }
      if (n) { plan(); changed(); } else if (N.seats.length > 1 && !out.length) send('all', 'beat', { rev: N.rev }, 0);
    }
  }
  function dropOff() { N.seats = N.seats.filter(function (s) { return s.on; }); }

  /* ---------- 房主 ---------- */
  function left() { return N.due ? Math.max(0, N.due - Date.now()) : 0; }
  function pack() {
    return { rev: N.rev, phase: N.phase, game: N.game, name: N.roomName, host: N.hostId, stop: pause.held(), time: N.time, ms: left(), talk: N.talk, clip: meta(),
      who: N.who.map(function (w, i) { return { id: w.id, name: w.name, avatar: w.avatar, off: off(i) }; }), seats: N.seats.map(function (s) { return { id: s.id, name: s.name, avatar: s.avatar, on: s.on }; }), g: N.v };
  }
  function full() { return { v: pack(), b: snap() }; } // 畫面＋整局備份
  function changed() {
    if (!boss()) return; N.rev++; N.v = N.g && E.view(N.g); N.mine = N.g && N.me >= 0 ? hand(N.me) : null;
    if (N.seats.length > 1) send('all', 'view', function () { return full(); }); save(); publishAd(); N.onChange();
  }
  function hand(i) { return Object.assign({ r: N.game, d: N.g.d }, E.mine(N.g, i)); }
  function dealTo(s, force) { // 手牌只送給本人，沒變就不重送
    var i = playerOf(s.id); if (i < 0 || !N.g || s.id === myId() || !s.on) return; var h = hand(i), sig = JSON.stringify(h); if (!force && N.told[s.id] === sig) return; N.told[s.id] = sig; send(s.id, 'mine', { h: h });
  }
  function deal() { N.seats.forEach(function (s) { dealTo(s); }); }
  function setTime(t) { if (boss() && N.phase !== 'playing') { N.time = E.normTime(t); changed(); } }
  function start() {
    if (!boss() || N.phase === 'playing') return false; dropOff(); if (N.seats.length < E.MIN) { changed(); return false; }
    pause.start(); N.who = N.seats.map(clean); N.me = playerOf(myId()); N.game++; N.told = {}; N.g = E.newGame(N.who.length, N.time); N.phase = 'playing'; dropClip(); step(); BR.syncVoiceScope(); return true;
  }
  function stop() { if (!boss() || N.phase !== 'playing') return; clearTimeout(N.stepTimer); N.g = null; N.phase = 'room'; N.due = 0; dropClip(); forget(); changed(); }
  function step() { // 換到下一步
    clearTimeout(N.stepTimer); N.due = 0; N.talk = 0; N.graced = false; N.graceTo = null; if (N.g.phase === 'tell' || N.g.phase === 'over') dropClip(); if (N.g.phase === 'over') { N.phase = 'over'; changed(); deal(); return; }
    plan(true); changed(); deal();
  }
  function run() { // 時間到，或大家都好了
    var g = N.g; if (g.phase === 'tell') { if (N.talk && !N.graced && !off(g.st)) { N.graced = true; N.due = 0; plan(); return; } E.pass(g); } else if (g.phase === 'play') E.closePlay(g); else if (g.phase === 'vote') E.closeVote(g); else E.next(g);
    step();
  }
  function plan(isNew) {
    clearTimeout(N.stepTimer); if (!boss() || N.phase !== 'playing') return; var g = N.g, ply = g.ply, gone = g.phase === 'tell' && off(g.st) === 1, sec = E.seconds(g.time, g.phase), still = function () { return N.g === g && g.ply === ply && N.phase === 'playing'; };
    if ((g.phase === 'play' || g.phase === 'vote') && !waiting().length) { run(); return; }
    if (N.graced && g.phase === 'tell') { if (!N.graceTo || N.graceTo.ply !== ply) N.graceTo = { ply: ply, at: Date.now() + GRACE }; }
    if (N.lost) { if (isNew) N.hold = sec * 1000; return; } // 我（房主）斷線中：先不倒數
    if (g.phase !== 'show' && pause.stuck(isNew ? 0 : N.graced && N.graceTo ? N.graceTo.at : N.due)) { N.due = N.talk = 0; N.graced = false; N.graceTo = null; return; } // 只剩斷線的人：停住等他（不限時也一樣）
    if (g.phase === 'show') { if (isNew) N.due = sec ? Date.now() + sec * 1000 : 0; } else if (!sec) { pause.pick(); N.due = 0; } else if (!N.graced) pause.clock(isNew, sec * 1000);
    var at = N.graced && g.phase === 'tell' ? N.graceTo.at : N.due; if (gone) { at = Math.min(at || Infinity, Date.now() + SKIP); N.due = at; } // 說書人不在：跳過
    var wait = Math.max(0, at - Date.now()) + (g.phase === 'show' ? 100 : 900);
    if (at) N.stepTimer = setTimeout(function () {
      if (!still() || care.wait()) return;
      if (g.phase !== 'show' && pause.expire()) N.stepTimer = setTimeout(function () { if (still()) { plan(); changed(); } }, 1000); else run();
    }, wait);
  }
  function waiting() { var g = N.g; return N.who.map(function (_, i) { return i; }).filter(function (i) { return !E.done(g, i) && off(i) !== 1; }); }
  function skip() { if (!boss() || N.phase !== 'playing') return; if (N.g.phase === 'tell') { E.pass(N.g); step(); } else run(); } // 房主按下一步／跳過
  function hostDo(id, type, m) {
    var i = playerOf(id), g = N.g; if (N.phase !== 'playing' || i < 0 || m.r !== N.game || m.ply !== g.ply) return false;
    if (type === 'tell') { if (!E.tell(g, i, m.c)) return false; if (E.goodClip(m.clip)) N.clip = { k: m.clip.k, n: m.clip.n, t: m.clip.t, parts: [], at: Date.now(), from: id }; step(); return true; }
    if (type === 'play') { if (!E.play(g, i, m.c)) return false; } else if (type === 'vote') { if (!E.vote(g, i, m.k)) return false; } else return false;
    if (!waiting().length) { run(); return true; } plan(); changed(); deal(); return true;
  }
  function setTalk(id, s) { s = s === 1 || s === 2 ? s : 0; if (N.phase !== 'playing' || N.g.phase !== 'tell' || playerOf(id) !== N.g.st || s === N.talk) return; N.talk = s; changed(); }
  function hostMessage(m) {
    if (heir.hostHear(m)) return;
    var id = String(m.id || ''), s = seatOf(id), came = false; if (!id || id === myId()) return;
    if (m.type === 'join') {
      var info = clean(m);
      if (s) { came = pause.heard(s, true); rename(info); s.on = true; s.seen = Date.now(); }
      else { if (N.seats.length >= MAX) { send(id, 'full'); return; } s = Object.assign(info, { on: true, seen: Date.now() }); N.seats.push(s); BR.toast(info.name + ' 進來了' + (N.phase === 'playing' && playerOf(id) < 0 ? '，先觀戰' : '')); BR.sfx('chat'); }
      if (came) plan(); changed(); dealTo(s, true); return;
    }
    if (!s) { if (m.type === 'ping' || m.type === 'sync') send(id, 'again', {}, 0); return; }
    came = m.type !== 'bye' && pause.heard(s); var was = s.on; s.seen = Date.now(); s.on = true;
    if (m.type === 'bye') { N.seats = N.seats.filter(function (x) { return x !== s; }); BR.toast(s.name + ' 離開了'); plan(); changed(); return; }
    if (came) { plan(); changed(); } if (!was) { if (!came) changed(); dealTo(s, true); }
    if (m.type === 'sync') { send(id, 'view', function () { return full(); }); dealTo(s, true); }
    else if (m.type === 'ping') { if (N.g && m.ply === N.g.ply) setTalk(id, m.talk); }
    else if (m.type === 'talk') { if (N.g && m.r === N.game && m.ply === N.g.ply) setTalk(id, m.s); }
    else if (m.type === 'part') { if (N.clip && (N.clip.any || N.clip.from === id)) gotPart(m); }
    else if (m.type === 'need') sendParts(id, m);
    else if (!hostDo(id, m.type, m)) { send(id, 'view', function () { return full(); }); dealTo(s, true); }
  }

  /* ---------- 客人 ---------- */
  function guestMessage(m) {
    if (heir.hear(m)) return;
    if (m.type === 'closed') { BR.toast('房主關閉房間了'); N.onChange('closed'); return; }
    if (m.type === 'full') { BR.toast('房間滿了（最多 ' + MAX + ' 個人）'); N.onChange('closed'); return; }
    var was = care.heard(); if (was && N.hold) { N.due = Date.now() + N.hold; N.hold = 0; if (m.type !== 'view') toHost('sync', {}, 0); } // 倒數接著走，再跟房主對時間
    if (m.type === 'again') { N.joined = false; toHost('join', myInfo()); }
    else if (m.type === 'beat') { if (N.joined && m.rev > N.rev) toHost('sync', {}, 0); }
    else if (m.type === 'mine') { var h = m.h; if (h && E.goodCards(h.hand) && E.goodCards(h.out) && h.vote >= -1 && h.vote < MAX) { N.mine = h; answered(); redo(); N.onChange(); return; } }
    else if (m.type === 'part') gotPart(m);
    else if (m.type === 'need') sendParts('host', m);
    else if (m.type === 'view' && gotView(m.v)) return;
    if (was) N.onChange();
  }
  /* 手上的牌是不是最新的 */
  function fresh() {
    var v = N.v, h = N.mine; if (N.phase === 'room' || !v || N.me < 0) return true; if (!h || h.r !== N.game || h.d !== v.d) return false;
    return N.me === v.st ? v.phase === 'tell' || h.out.length === 1 : !(v.phase === 'play' && v.done[N.me]) && v.phase !== 'vote' && v.phase !== 'show' ? true : h.out.length === E.need(v.n);
  }
  function gotView(v) {
    if (!v || !Array.isArray(v.seats) || !Array.isArray(v.who) || v.who.length > MAX || (N.joined && v.rev < N.rev) || (v.phase !== 'room' && !E.goodView(v.g, v.who.length)) || !v.seats.some(function (s) { return s && s.id === myId(); })) return false;
    N.joined = true; N.rev = v.rev; var old = N.game + '/' + (N.v && N.v.ply), oldRound = N.game + '/' + (N.v && N.v.round);
    N.game = v.game; N.roomName = String(v.name || '').slice(0, 16); N.phase = v.phase === 'playing' || v.phase === 'over' ? v.phase : 'room'; N.time = E.normTime(v.time);
    N.seats = v.seats.slice(0, MAX).map(function (s) { return Object.assign(clean(s), { on: !!s.on }); }); N.who = v.who.map(function (w) { return Object.assign(clean(w), { off: +w.off || 0 }); });
    N.me = playerOf(myId()); N.hold = 0; N.due = v.ms > 0 ? Date.now() + Math.min(180000, v.ms) : 0; N.v = N.phase === 'room' ? null : v.g; N.talk = v.talk === 1 || v.talk === 2 ? v.talk : 0;
    if (oldRound !== N.game + '/' + (N.v && N.v.round) || N.phase !== 'playing') dropClip(); if (old !== N.game + '/' + (N.v && N.v.ply)) N.myTalk = 0;
    if (E.goodClip(v.clip) && (!N.clip || N.clip.k !== v.clip.k)) { dropClip(); N.clip = { k: v.clip.k, n: v.clip.n, t: v.clip.t, parts: N.up && N.up.k === v.clip.k ? N.up.parts.slice() : [], at: Date.now() }; ready(); }
    if (!v.clip && N.clip && !N.clip.url) dropClip(); // 換房主後大家都湊不齊的錄音：不再等
    pause.read(v.stop); answered(); redo(); BR.syncVoiceScope(); N.onChange(); return true;
  }

  /* ---------- 動作：用這張出題、出這張、投這張。客人送給房主，沒回音會自己再送 ---------- */
  function act(type, extra) {
    if (!N.v || N.phase !== 'playing') return false; var m = Object.assign({ r: N.game, ply: N.v.ply }, extra); if (boss()) return hostDo(myId(), type, m);
    if (N.want && (N.want.type !== 'vote' || type !== 'vote')) return false; if (!toHost(type, m)) { BR.toast('連線中，等一下再試'); return false; }
    N.want = { type: type, m: m, n: 0, out: N.mine ? N.mine.out.length : 0 }; again(); return true;
  }
  function again() { clearTimeout(N.wantTimer); N.wantTimer = setTimeout(function () { var w = N.want; if (!w) return; if (N.lost || Date.now() - N.lastHost > 5000) { again(); return; } /* 房主不見了：先留著，換人或他回來再送 */ if (++w.n > 6) { N.want = null; N.onChange(); return; } toHost(w.type, w.m); again(); }, RETRY); }
  function answered() {
    var w = N.want; if (!w) return; if (N.v && N.phase === 'playing' && N.v.ply === w.m.ply && N.game === w.m.r && !(w.type === 'play' && N.mine && N.mine.out.indexOf(w.m.c) >= 0) && !(w.type === 'vote' && N.mine && N.mine.vote === w.m.k)) return;
    N.want = null; clearTimeout(N.wantTimer);
  }
  function myVote() { return N.want && N.want.type === 'vote' ? N.want.m.k : N.mine ? N.mine.vote : -1; }
  function talk(s) { N.myTalk = s; if (boss()) setTalk(myId(), s); else if (N.v) toHost('talk', { s: s, r: N.game, ply: N.v.ply }); }
  /* 說書人送出：圖的號碼＋錄音（沒錄到就只有圖） */
  function tell(c, clip) {
    if (!N.v || N.v.phase !== 'tell' || N.v.st !== N.me || N.want) return false; var up = null;
    if (clip) { var p = E.cut(clip.data); if (p.length && p.length <= E.PARTS) up = { k: N.game + '-' + N.v.round + '-' + Math.random().toString(36).slice(2, 10) + 'xx', n: p.length, t: clip.type, parts: p }; }
    N.up = up; if (!act('tell', { c: c, clip: up ? { k: up.k, n: up.n, t: up.t } : null })) return false;
    if (up) { if (boss()) { N.clip = Object.assign({ at: Date.now(), from: myId() }, up); up.parts.forEach(function (_, i) { sendPart('all', i); }); ready(); } else up.parts.forEach(function (_, i) { setTimeout(function () { if (N.up === up) upPart(i); }, 150 * (i + 1)); }); }
    return true;
  }

  /* ---------- 錄音：分段傳、少了哪段就再要 ---------- */
  function upPart(i) { toHost('part', { k: N.up.k, i: i, d: N.up.parts[i] }); }
  function sendPart(id, i) { var c = N.clip; send(id, 'part', { k: c.k, i: i, d: c.parts[i] }); }
  function sendParts(id, m) {
    var c = id === 'host' && N.up && N.up.k === m.k ? N.up : N.clip; if (!c || m.k !== c.k || !Array.isArray(m.miss)) return;
    m.miss.slice(0, E.PARTS).forEach(function (i) { if (!c.parts[i]) return; if (id === 'host') toHost('part', { k: c.k, i: i, d: c.parts[i] }); else if (!out.some(function (x) { return x.type === 'part' && (x.id === id || x.id === 'all') && x.extra.i === i; })) sendPart(id, i); });
  }
  function gotPart(m) {
    var c = N.clip; if (!c || c.k !== m.k || !(m.i >= 0 && m.i < c.n) || m.i % 1 || c.parts[m.i] || !E.goodPart(m.d)) return;
    c.parts[m.i] = m.d; c.at = Date.now(); if (boss()) sendPart('all', m.i); ready();
  }
  function missing() { var c = N.clip, a = []; for (var i = 0; c && i < c.n; i++) if (!c.parts[i]) a.push(i); return a; }
  function askParts() {
    var c = N.clip, miss = missing(); if (!miss.length || Date.now() - c.at < 1800) return; var m = { k: c.k, miss: miss };
    if (!boss()) { toHost('need', m); return; } if (!c.any) { send(c.from, 'need', m); return; }
    var on = N.seats.filter(function (s) { return s.on && s.id !== myId(); }); if (N.lost || !on.length) return; // 我是接手的：輪流跟每個人要，問完兩輪都沒有就算了
    if (c.asked >= Math.max(4, on.length * 2)) { dropClip(); changed(); return; } send(on[c.asked++ % on.length].id, 'need', m);
  }
  function ready() {
    var c = N.clip; if (!c || c.url || missing().length) return;
    try { var s = atob(c.parts.join('')), b = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); c.blob = new Blob([b], { type: c.t }); c.url = URL.createObjectURL(c.blob); } catch (e) { c.url = ''; c.bad = true; }
    N.onChange();
  }
  function dropClip() { var c = N.clip; if (c && c.url) { try { URL.revokeObjectURL(c.url); } catch (e) {} } N.clip = null; if (N.onDrop && c) N.onDrop(); }

  document.addEventListener('visibilitychange', function () {
    if (!N.mode || document.hidden) return;
    care.back(); if (!boss() && N.joined) toHost('sync', {}, 0); beat();
  });
  window.addEventListener('pagehide', function (e) { if (e.persisted || !N.mode || N.phase === 'playing') return; if (!boss()) toHost('bye'); }); // 房主可能只是重新整理，等他回來

  window.TaleNet = { state: N, rooms: rooms, onRoom: onRoom, create: create, join: join, leave: leave, start: start, stop: stop, skip: skip, setTime: setTime, updateMe: updateMe, act: act, tell: tell, talk: talk, saved: saved, resume: resume, left: left, fresh: fresh, myVote: myVote,
    sending: function () { return !!N.want; }, off: off, isHost: boss,
    onMessage: function (topic, m) {
      if (boss() && topic === BR.topicToHost()) hostMessage(m);
      else if (N.mode === 'guest' && (topic === BR.topicGuest(myId()) || topic === BR.topicGuest('all'))) guestMessage(m);
    },
    onConnect: function () { care.online(); if (boss()) { N.told = {}; changed(); deal(); beat(); } else if (N.mode === 'guest') { if (N.joined) toHost('sync', {}, 0); beat(); } } };
})();
