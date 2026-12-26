/* 阿瓦隆 avalon-net.js — 房間、發身分、電腦補位（畫面在 avalon.js，規則在 avalon-engine.js）
   房主是裁判：大家的身分只存在房主手機，每個人只收得到自己的，結束才公布。
   討論不限時。真人斷線 GONE 毫秒後由電腦先代打，回來就自己玩。
   公開連線一條每秒最多約 10 則：房主送出去的都排隊，隔 SEND 毫秒一則。照 bluff-net.js 改的，兩邊都有的毛病要一起改。 */
(function () {
  'use strict';
  var E = window.AvalonEngine, BR = window.__avalonBridge;
  if (!E || !BR) return;
  var ROOM = 'catmj-avalon-room', KEEP = 30 * 60000, OFF = 15000, QUIET = 8000, GONE = 20000, MAX = E.MAX, SEND = 170, SHOWVOTE = 8000, SHOWQUEST = 10000;
  var AIS = [['張飛', 'zhangfei'], ['關公', 'guangong'], ['劉備', 'liubei'], ['趙雲', 'zhaoyun'], ['孔明', 'glasses'], ['黃忠', 'uncle'], ['貂蟬', 'beauty']]; // 和吹牛骰子一樣
  var N = { mode: null, rooms: {}, onChange: function () {}, onRooms: function () {}, onOver: function () {} }, out = [], outTimer = null;
  reset();
  function reset() {
    clearTimeout(N.stepTimer); clearInterval(N.timer); out = [];
    N.mode = null; N.phase = ''; N.token = null; N.roomName = ''; N.hostId = ''; N.seats = []; N.who = []; N.me = -1; N.total = E.MIN;
    N.game = 0; N.rev = 0; N.g = null; N.v = null; N.card = null; N.got = null; N.lastHost = 0; N.joined = false; N.sent = ''; N.sentAt = 0; N.lost = ''; N.heal = 0; N.healAt = 0; N.beatAt = 0; N.mine = null; BR.keepAwake(false);
  }
  function boss() { return N.mode === 'host'; }
  function myId() { return BR.state.clientId; }
  function clean(m) { return { id: String(m.id || '').slice(0, 60), name: String(m.name || '').trim().slice(0, 10) || '家人', avatar: BR.normalizeAvatarId(m.avatar, 'handsome') }; }
  function myInfo() { return clean({ id: myId(), name: BR.state.nickname, avatar: BR.state.avatarId }); }
  function seatOf(id) { return N.seats.filter(function (s) { return s.id === id; })[0]; }
  function playerOf(id) { for (var i = 0; i < N.who.length; i++) if (N.who[i].id === id) return i; return -1; }
  function away(i) { var w = N.who[i], s; if (!w || w.ai) return false; s = seatOf(w.id); return !s || !s.on; }
  function off(i) { return boss() ? away(i) : !!(N.who[i] && N.who[i].off); }
  function noLeader() { var v = N.v; return !!v && (!!N.who[v.leader].ai || off(v.leader)); } // 隊長是電腦或不在：大家都可以按開始投票
  function bots() { return Math.max(0, N.total - N.seats.length); }
  function toHost(type, extra, qos) { return BR.mqttPublish(BR.topicToHost(), Object.assign({ game: 'avalon', type: type, id: myId() }, extra), qos); }
  function send(id, type, extra, qos) {
    if (!boss()) return;
    if (type === 'view' || type === 'card') out = out.filter(function (m) { return m.id !== id || m.type !== type; });
    out.push({ id: id, type: type, extra: extra, qos: qos, token: N.token }); if (!outTimer) pump();
  }
  function pump() { var m = out.shift(); if (!m) { outTimer = null; return; } post(m); outTimer = setTimeout(pump, SEND); }
  function post(m) { if (m.token === N.token) BR.mqttPublish(BR.topicGuest(m.id), Object.assign({ game: 'avalon', type: m.type }, typeof m.extra === 'function' ? m.extra() : m.extra), m.qos); }

  /* ---------- 大廳的房間清單 ---------- */
  function onRoom(m) {
    if (m.type === 'avalon-closed') { if (N.rooms[m.roomId] && N.rooms[m.roomId].hostId === m.hostClientId) delete N.rooms[m.roomId]; }
    else if (m.type === 'avalon-room' && /^[0-9a-f]{20,80}$/.test(m.roomId))
      N.rooms[m.roomId] = { roomId: m.roomId, hostId: String(m.hostClientId || ''), name: String(m.name || '').slice(0, 16) || '阿瓦隆房間', humans: Math.max(1, Math.min(MAX, Math.floor(m.humans) || 1)), playing: m.status === 'playing', ts: Date.now() };
    N.onRooms();
  }
  function rooms() {
    var now = Date.now(); Object.keys(N.rooms).forEach(function (k) { if (now - N.rooms[k].ts > 12000) delete N.rooms[k]; });
    return Object.keys(N.rooms).map(function (k) { return N.rooms[k]; }).sort(function (a, b) { return a.playing - b.playing || (a.name < b.name ? -1 : 1); });
  }
  function publishAd() {
    var now = Date.now(); if (!boss() || now - (N.adAt || 0) < 1500) return; N.adAt = now;
    BR.mqttPublish(BR.topicHallRooms(), { type: 'avalon-room', roomId: N.token, hostClientId: myId(), name: N.roomName, humans: N.seats.filter(function (s) { return s.on; }).length, status: N.phase === 'playing' ? 'playing' : 'waiting' }, 0);
  }

  /* ---------- 進出 ---------- */
  function enter(mode, token, name) { reset(); N.adAt = 0; N.mode = mode; N.token = token; N.roomName = name; N.phase = 'room'; N.timer = setInterval(beat, 2000); BR.enterRoom(token, name); BR.keepAwake(true, function () { if (N.phase === 'room') N.onChange(); }); }
  function create() { var me = myInfo(); enter('host', BR.randomToken(), (me.name + '的房間').slice(0, 16)); N.hostId = me.id; N.seats = [Object.assign(me, { on: true, seen: 0 })]; N.joined = true; changed(); }
  function join(room) { enter('guest', room.roomId, room.name); N.hostId = room.hostId; N.lastHost = Date.now(); N.onChange(); knock(room.roomId, 0); }
  function knock(token, n) { if (N.token !== token || N.joined || n > 6) return; toHost('join', myInfo()); setTimeout(function () { knock(token, n + 1); }, 600); }
  function sayClosed() { out = []; post({ id: 'all', type: 'closed', token: N.token }); BR.mqttPublish(BR.topicHallRooms(), { type: 'avalon-closed', roomId: N.token, hostClientId: myId() }, 1); }
  function leave() { if (!N.mode) return; if (boss()) { sayClosed(); forget(); } else toHost('bye'); reset(); BR.leaveRoom(); }
  function forget() { try { localStorage.removeItem(ROOM); } catch (e) {} }
  function save() { try { localStorage.setItem(ROOM, JSON.stringify({ ts: Date.now(), id: myId(), token: N.token, roomName: N.roomName, seats: N.seats, who: N.who, total: N.total, game: N.game, rev: N.rev, g: N.g, phase: N.phase })); } catch (e) {} }
  function saved() {
    try { var s = JSON.parse(localStorage.getItem(ROOM)); return s && s.id === myId() && s.phase === 'playing' && s.g && Array.isArray(s.who) && s.g.n === s.who.length && Date.now() - s.ts < KEEP ? s : null; } catch (e) { return null; }
  }
  function resume() {
    var s = saved(); if (!s) return false; enter('host', s.token, s.roomName); N.hostId = myId(); N.joined = true;
    ['seats', 'who', 'total', 'game', 'g', 'phase'].forEach(function (k) { N[k] = s[k]; });
    N.rev = s.rev + 5; N.me = playerOf(myId()); N.seats.forEach(function (x) { x.seen = Date.now(); x.on = true; }); changed(); plan(); deal(); BR.syncVoiceScope(); return true;
  }
  function updateMe() { if (N.mode === 'guest') toHost('join', myInfo()); else if (boss()) { rename(myInfo()); changed(); } }
  function rename(info) { Object.assign(seatOf(info.id), info); N.who.forEach(function (w) { if (w.id === info.id) Object.assign(w, info); }); }
  /* 收不到消息是誰的問題？自己沒連上、什麼都收不到，或房主還在大廳報平安（只有我收不到）：是我。其他：房主 */
  function myFault(now) { var ad = N.rooms[N.token]; return !BR.linked() || now - BR.heard() > 10000 || (!boss() && !!ad && now - ad.ts < 6000); }
  /* 自己修：先重新登記房間、跟房主要最新畫面；6 秒後還是不行，整條重連。輪流試 */
  function heal(now, hard) {
    if (!BR.linked() || now - N.healAt < 6000) return; N.healAt = now; N.heal++;
    if (N.heal % 2 || !hard) { BR.resubRoom(); if (!boss() && N.joined) toHost('sync', {}, 0); } else BR.relink();
  }
  function lost(who) { if (N.lost === who) return; N.lost = who; N.onChange(); }
  function woke(now) { if (boss()) N.seats.forEach(function (s) { s.seen = now; }); else N.lastHost = now; }
  function beat() { // 每 2 秒：報平安、補漏、看誰斷線
    var now = Date.now(); if (N.beatAt && now - N.beatAt > 10000) woke(now); N.beatAt = now; // 手機睡著剛醒：先不要說別人斷線
    if (N.mode === 'guest') {
      toHost(N.joined ? 'ping' : 'join', N.joined ? {} : myInfo(), 0); var quiet = now - N.lastHost, me = quiet > QUIET && myFault(now);
      if (quiet > QUIET) heal(now, me); lost(me ? 'me' : quiet > OFF ? 'host' : '');
      if (N.lost === 'host' && N.phase !== 'playing' && now - N.lastHost > 25000) { BR.toast('房主離線了，回到大廳'); N.onChange('closed'); }
    } else if (boss()) {
      publishAd(); var n = 0, others = N.seats.filter(function (s) { return s.id !== myId() && s.on; }), all = others.length > 0 && others.every(function (s) { return now - s.seen > QUIET; });
      lost(N.seats.length > 1 && myFault(now) ? 'me' : ''); if (all) heal(now, others.length > 1); else N.heal = 0;
      if (N.lost) return; // 是我自己斷線：不要當成大家都斷線、叫電腦代打
      others.forEach(function (s) { if (now - s.seen > OFF) { s.on = false; n++; if (N.phase === 'playing') BR.toast(s.name + ' 斷線了'); } });
      if (N.phase !== 'playing' && N.seats.some(function (s) { return !s.on; })) { dropOff(); n++; }
      if (n) { changed(); plan(); } else if (N.seats.length > 1 && !out.length) send('all', 'beat', { rev: N.rev }, 0);
    }
  }
  function dropOff() { N.seats = N.seats.filter(function (s) { return s.on; }); }

  /* ---------- 房主 ---------- */
  function pack() {
    return { rev: N.rev, phase: N.phase, game: N.game, name: N.roomName, host: N.hostId, total: N.total, who: N.who.map(function (w, i) { return { id: w.id, name: w.name, avatar: w.avatar, ai: w.ai ? 1 : 0, off: away(i) ? 1 : 0 }; }),
      seats: N.seats.map(function (s) { return { id: s.id, name: s.name, avatar: s.avatar, on: s.on }; }), g: N.v };
  }
  function changed() {
    if (!boss()) return; N.rev++; N.v = N.g && E.view(N.g); N.card = N.g && N.me >= 0 ? E.secret(N.g, N.me) : null; N.mine = N.g && N.me >= 0 && N.g.acts[N.me] >= 0 ? N.g.acts[N.me] : null;
    if (N.seats.length > 1) send('all', 'view', function () { return { v: pack() }; }); save(); publishAd(); N.onChange();
  }
  function dealTo(s) { var i = playerOf(s.id); if (i < 0 || !N.g || s.id === myId() || !s.on) return; send(s.id, 'card', { r: N.game, s: E.secret(N.g, i) }); }
  function deal() { N.seats.forEach(dealTo); }
  function setTotal(t) { if (boss() && N.phase !== 'playing' && t >= E.MIN && t <= MAX && t % 1 === 0) { N.total = t; changed(); } }
  function start() {
    if (!boss() || N.phase === 'playing') return false; dropOff(); var names = N.seats.map(function (s) { return s.name; });
    var who = N.seats.map(clean).concat(AIS.filter(function (a) { return names.indexOf(a[0]) < 0; }).slice(0, bots()).map(function (a, i) { return { id: 'ai-' + i, name: a[0], avatar: BR.normalizeAvatarId(a[1], 'handsome'), ai: 1 }; }));
    if (who.length < E.MIN) { changed(); return false; }
    for (var i = who.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = who[i]; who[i] = who[j]; who[j] = t; } // 座位打散，電腦才不會都坐一起
    N.who = who; N.me = playerOf(myId()); N.game++; N.g = E.newGame(who.length); N.phase = 'playing'; changed(); plan(); deal(); BR.syncVoiceScope(); return true;
  }
  function stop() { if (!boss() || N.phase !== 'playing') return; clearTimeout(N.stepTimer); N.g = null; N.v = null; N.card = null; N.phase = 'room'; forget(); changed(); }
  function moved() {
    var end = N.g.phase === 'over' && N.phase === 'playing'; if (end) { N.phase = 'over'; clearTimeout(N.stepTimer); } changed(); plan();
    if (end) N.onOver(E.record(N.g, N.who.map(function (w, i) { return { name: w.name, avatar: w.avatar, skip: !!w.ai || away(i) }; }), Date.now()));
  }
  function humans() { return N.who.some(function (w, i) { return !w.ai && !away(i); }); }
  /* 排下一件自動的事：電腦動作、幫不在的人代打、看完結果往下走 */
  function plan() {
    clearTimeout(N.stepTimer); if (!boss() || N.phase !== 'playing') return; var g = N.g, ply = g.ply, ms, run, list = E.waiting(g);
    if (g.phase === 'voted' || g.phase === 'quested') { ms = g.phase === 'voted' ? SHOWVOTE : SHOWQUEST; run = goOn; }
    else {
      if (g.phase === 'pick' && g.team.length === E.size(g)) { if (humans()) return; ms = 1000; run = function () { E.call(g); moved(); }; } // 人選好了，等真人討論完
      else {
        var ai = list.filter(function (i) { return N.who[i].ai; }), gone = list.filter(away); if (!ai.length && !gone.length) return;
        ms = ai.length ? (g.phase === 'kill' ? 6000 : 1200 + Math.random() * 1200) : gone.some(function (i) { return !seatOf(N.who[i].id); }) ? 3000 : GONE;
        run = function () { (ai.length ? ai : gone.filter(away)).forEach(function (i) { if (g.ply === ply) E.auto(g, i); }); moved(); };
      }
    }
    N.stepTimer = setTimeout(function () { if (N.g === g && g.ply === ply && N.phase === 'playing') run(); }, ms);
  }
  function goOn() { E.next(N.g); moved(); }
  function skip() { if (boss() && N.phase === 'playing' && (N.g.phase === 'voted' || N.g.phase === 'quested')) goOn(); }
  function lazy() { return boss() && N.phase === 'playing' ? E.waiting(N.g).filter(function (i) { return i !== N.me; }) : []; } // 還在等誰
  function hurry() { // 房主：有人一直沒按，請電腦幫他按
    var g = N.g, ply, list = lazy(); if (!list.length) return false; ply = g.ply;
    if (g.phase === 'pick') { if (g.team.length !== E.size(g)) E.auto(g, g.leader); E.call(g); } else list.forEach(function (i) { if (g.ply === ply) E.auto(g, i); });
    moved(); return true;
  }
  function hostDo(id, type, m) {
    var i = playerOf(id), g = N.g, done; if (N.phase !== 'playing' || i < 0 || m.r !== N.game || m.ply !== g.ply) return false;
    if (type === 'ready') done = E.ready(g, i);
    else if (type === 'pick') done = i === g.leader && E.pick(g, m.team);
    else if (type === 'call') done = (i === g.leader && (!m.team || E.pick(g, m.team)) || !!N.who[g.leader].ai || away(g.leader)) && E.call(g);
    else if (type === 'vote') done = E.vote(g, i, !!m.yes);
    else if (type === 'quest') done = E.act(g, i, !!m.yes);
    else if (type === 'kill') done = E.kill(g, i, m.to);
    if (!done) return false; moved(); return true;
  }
  function hostMessage(m) {
    var id = String(m.id || ''), s = seatOf(id); if (!id || id === myId()) return;
    if (m.type === 'join') {
      var info = clean(m);
      if (s) { if (!s.on) BR.toast(s.name + ' 回來了'); rename(info); s.on = true; s.seen = Date.now(); }
      else { if (N.seats.length >= MAX) { send(id, 'full'); return; } s = Object.assign(info, { on: true, seen: Date.now() }); N.seats.push(s); BR.toast(info.name + ' 進來了' + (N.phase === 'playing' && playerOf(id) < 0 ? '，先觀戰' : '')); BR.sfx('chat'); }
      changed(); plan(); dealTo(s); return;
    }
    if (!s) { if (m.type === 'ping' || m.type === 'sync') send(id, 'again', {}, 0); return; }
    s.seen = Date.now(); var was = s.on; s.on = true;
    if (m.type === 'bye') { N.seats = N.seats.filter(function (x) { return x !== s; }); BR.toast(s.name + ' 離開了' + (N.phase === 'playing' && playerOf(id) >= 0 ? '，電腦代打' : '')); changed(); plan(); return; }
    if (!was) { BR.toast(s.name + ' 回來了'); changed(); plan(); dealTo(s); }
    if (m.type === 'sync') { send(id, 'view', function () { return { v: pack() }; }); dealTo(s); }
    else if (m.type !== 'ping' && !hostDo(id, m.type, m)) send(id, 'view', function () { return { v: pack() }; });
  }

  /* ---------- 客人 ---------- */
  function guestMessage(m) {
    if (m.type === 'closed') { BR.toast('房主關閉房間了'); N.onChange('closed'); return; }
    if (m.type === 'full') { BR.toast('房間滿了（最多 ' + MAX + ' 個人）'); N.onChange('closed'); return; }
    N.lastHost = Date.now(); var was = N.lost; N.lost = ''; N.heal = 0;
    if (m.type === 'again') { N.joined = false; toHost('join', myInfo()); }
    else if (m.type === 'beat') { if (N.joined && (m.rev > N.rev || (N.phase === 'playing' && N.me >= 0 && !N.card))) toHost('sync', {}, 0); }
    else if (m.type === 'card') { if (m.s && E.ROLES[m.s.role] && Array.isArray(m.s.see) && m.s.see.every(function (x) { return x >= 0 && x < MAX && x % 1 === 0; })) { N.got = { r: m.r, s: m.s }; fit(); N.onChange(); return; } }
    else if (m.type === 'view' && gotView(m.v)) return;
    if (was) N.onChange();
  }
  function fit() { N.card = N.got && N.phase !== 'room' && N.me >= 0 && N.got.r === N.game ? N.got.s : null; }
  function goodGame(g, n) {
    var idx = function (x) { return x >= 0 && x < n && x % 1 === 0; }, list = function (a) { return Array.isArray(a) && a.length <= n && a.every(idx); }, bits = function (a) { return Array.isArray(a) && a.length === n && a.every(function (x) { return x === 0 || x === 1; }); };
    return !!g && g.n === n && !!E.SIZES[n] && idx(g.leader) && g.quest >= 0 && g.quest < 5 && g.quest % 1 === 0 && g.rejects >= 0 && g.rejects <= E.REJECTS && list(g.team) && bits(g.done) && ['look', 'pick', 'vote', 'voted', 'quest', 'quested', 'kill', 'over'].indexOf(g.phase) >= 0 &&
      Array.isArray(g.log) && g.log.length <= 25 && g.log.every(function (l) { return l && idx(l.leader) && list(l.team) && bits(l.votes) && l.q >= 0 && l.q < 5; }) && Array.isArray(g.results) && g.results.length <= 5 && g.results.every(function (r) { return r && list(r.team) && r.fails >= 0 && r.fails <= 5; }) &&
      (g.phase !== 'voted' || g.log.length > 0) && (g.phase !== 'quested' || g.results.length > 0) && ((g.phase !== 'kill' && g.phase !== 'over') || list(g.evils)) && (g.phase !== 'kill' || idx(g.killer)) && (g.phase !== 'over' || (Array.isArray(g.roles) && g.roles.length === n && g.roles.every(function (r) { return !!E.ROLES[r]; }) && (g.target === -1 || idx(g.target))));
  }
  function gotView(v) {
    if (!v || !Array.isArray(v.seats) || !Array.isArray(v.who) || v.who.length > MAX || (N.joined && v.rev < N.rev) || (v.phase !== 'room' && !goodGame(v.g, v.who.length)) || !v.seats.some(function (s) { return s && s.id === myId(); })) return false;
    var old = N.game + '/' + (N.v && N.v.ply);
    N.joined = true; N.rev = v.rev; N.game = v.game; N.roomName = String(v.name || '').slice(0, 16); N.phase = v.phase === 'playing' || v.phase === 'over' ? v.phase : 'room'; N.total = E.SIZES[v.total] ? v.total : E.MIN;
    N.seats = v.seats.slice(0, MAX).map(function (s) { return Object.assign(clean(s), { on: !!s.on }); }); N.who = v.who.map(function (w) { return Object.assign(clean(w), { ai: w.ai ? 1 : 0, off: !!w.off }); });
    N.me = playerOf(myId()); N.v = N.phase === 'room' ? null : v.g; if (old !== N.game + '/' + (N.v && N.v.ply)) { N.mine = null; N.sent = ''; } fit(); BR.syncVoiceScope(); N.onChange(); return true;
  }
  /* 我要做的事：房主直接做，客人送給房主 */
  function act(type, extra) {
    if (!N.v) return false; var m = Object.assign({ r: N.game, ply: N.v.ply }, extra); if (boss()) return hostDo(myId(), type, m);
    if (type !== 'pick' && sending()) return true; if (!toHost(type, m)) { BR.toast('連線中，等一下再試'); return false; }
    if (type === 'pick') return true; if (type === 'vote' || type === 'quest') N.mine = m.yes ? 1 : 0; N.sent = type; N.sentAt = Date.now(); return true;
  }
  function sending() { return !!N.sent && Date.now() - N.sentAt < 3000; }

  document.addEventListener('visibilitychange', function () {
    if (!N.mode || document.hidden) return; var now = Date.now();
    woke(now); if (!boss() && N.joined) toHost('sync', {}, 0); beat();
  });
  window.addEventListener('pagehide', function (e) { if (e.persisted || !N.mode || N.phase === 'playing') return; if (boss()) sayClosed(); else toHost('bye'); });

  window.AvalonNet = { state: N, rooms: rooms, onRoom: onRoom, create: create, join: join, leave: leave, start: start, stop: stop, skip: skip, hurry: hurry, lazy: lazy, offNames: function () { return boss() && N.phase === 'playing' ? N.seats.filter(function (s) { return !s.on && playerOf(s.id) >= 0; }).map(function (s) { return s.name; }) : []; }, setTotal: setTotal, bots: bots, updateMe: updateMe, act: act, sending: sending, saved: saved, resume: resume, off: off, noLeader: noLeader, isHost: boss,
    onMessage: function (topic, m) {
      if (boss() && topic === BR.topicToHost()) hostMessage(m);
      else if (N.mode === 'guest' && (topic === BR.topicGuest(myId()) || topic === BR.topicGuest('all'))) guestMessage(m);
    },
    onConnect: function () { var now = Date.now(); if (boss()) { woke(now); changed(); deal(); beat(); } else if (N.mode === 'guest') { N.lastHost = Math.max(N.lastHost, now - QUIET); /* 剛接上：給房主幾秒回話 */ if (N.joined) toHost('sync', {}, 0); beat(); } } };
})();
