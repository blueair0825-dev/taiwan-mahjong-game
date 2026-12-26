/* 超級猜一猜 sketch-net.js — 連線房間（畫面在 sketch.js，規則在 sketch-engine.js）。做法和 draw-net.js 一樣，兩邊都有的毛病要一起改
   房主是裁判。畫的時候不傳，交出去才傳一整張；房主收到就轉給大家先存著，輪到那張圖時馬上看得到，沒收到的自己再要一次。
   公共 MQTT 每條連線每秒最多收 10 則，超過會被丟掉：房主的圖一張一張排隊送，進度合併著送。 */
(function () {
  'use strict';
  var E = window.SketchEngine, BR = window.__sketchBridge;
  if (!E || !BR) return;
  var SAVE = 'catmj-sketch-room', PAGE = 'catmj-sketch-pg-', LAST = 'catmj-sketch-last', USED = 'catmj-draw-used';
  var KEEP = 15 * 60000, ROLL = 6000, GRACE = 10000, GAP = 260, EMOS = ['😂', '👏', '❤️', '😱', '🤪', '👍'];
  var PHASES = ['pick', 'draw', 'guess', 'judge', 'reveal', 'vote'], THEMES = window.SketchThemes;
  var N = { mode: null, rooms: {}, onChange: function () {}, onRooms: function () {}, onEmo: function () {}, onOver: function () {} };
  /* 斷線照顧（app.js 的 roomCare）：房主自己斷線或手機睡著時倒數先停，回來接著倒數，至少給 REST 秒 */
  var REST = 8000, care = BR.roomCare(N, { sync: function () { toHost('sync'); },
    lost: function (who) { if (N.mode === 'host' && playing()) { if (who) rest(Date.now()); else again(); } N.onChange(); },
    away: function (s) { if (playing()) BR.toast(s.name + ' 斷線了'); }, woke: function (last) { if (N.mode === 'host' && playing()) { rest(last); again(); } } });
  function rest(at) { if (N.deadline) N.hold = Math.max(1, N.deadline - at); N.deadline = 0; }
  function again() { var l = N.deadline ? N.deadline - Date.now() : N.hold; N.hold = 0; N.deadline = l ? Date.now() + Math.max(REST, l) : 0; changed(); tick(); }
  reset();
  function reset() {
    clearTimeout(N.sendTimer); clearTimeout(N.outTimer); clearTimeout(N.emoTimer); clearInterval(N.timer);
    N.mode = null; N.phase = ''; N.token = null; N.roomName = ''; N.hostId = ''; N.seats = []; N.who = []; N.me = -1; N.dice = null; N.rollEnd = 0; N.round = 0; N.rev = 0; N.time = 'normal'; N.theme = 'all';
    N.total = {}; N.g = null; N.v = null; N.pages = {}; N.lack = {}; N.deadline = 0; N.lastHost = 0; N.joined = false; N.hold = 0; care.reset(); N.mine = null; N.out = []; N.emoBox = [];
    N.sendTimer = N.outTimer = N.emoTimer = 0; N.sentAt = 0; N.sentRev = 0; N.pageAt = 0;
  }
  function read(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
  function write(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function drop(k) { try { localStorage.removeItem(k); } catch (e) {} }
  function myId() { return BR.state.clientId; }
  function clean(m) {
    return { id: String(m.id || '').slice(0, 60), name: String(m.name || '').trim().slice(0, 10) || '家人', avatar: BR.normalizeAvatarId(m.avatar, 'handsome') };
  }
  function myInfo() { return clean({ id: myId(), name: BR.state.nickname, avatar: BR.state.avatarId }); }
  function seatOf(id) { return N.seats.filter(function (s) { return s.id === id; })[0]; }
  function playerOf(id) { for (var i = 0; i < N.who.length; i++) if (N.who[i].id === id) return i; return -1; }
  function online(i) { var s = N.who[i] && seatOf(N.who[i].id); return !!(s && s.on); }
  function playing() { return PHASES.indexOf(N.phase) >= 0; }
  function timed() { return playing() && N.phase !== 'reveal'; } // 有時間限制、等大家做完的階段
  function toHost(type, extra, qos) { return BR.mqttPublish(BR.topicToHost(), Object.assign({ game: 'sketch', type: type, id: myId() }, extra), qos); }
  function toGuest(id, type, extra, qos) { return BR.mqttPublish(BR.topicGuest(id), Object.assign({ game: 'sketch', type: type }, extra), qos); }

  /* ---------- 大廳的房間清單（自己的訊息種類，舊版會略過） ---------- */
  function onRoom(m) {
    if (m.type === 'sketch-closed') { if (N.rooms[m.roomId] && N.rooms[m.roomId].hostId === m.hostClientId) delete N.rooms[m.roomId]; }
    else if (m.type === 'sketch-room' && /^[0-9a-f]{20,80}$/.test(m.roomId))
      N.rooms[m.roomId] = { roomId: m.roomId, hostId: String(m.hostClientId || ''), name: String(m.name || '').slice(0, 16) || '超級猜一猜房間',
        humans: Math.max(1, Math.min(E.MAX, Math.floor(m.humans) || 1)), playing: m.status === 'playing', ts: Date.now() };
    N.onRooms();
  }
  function rooms() {
    var now = Date.now();
    Object.keys(N.rooms).forEach(function (k) { if (now - N.rooms[k].ts > 12000) delete N.rooms[k]; });
    return Object.keys(N.rooms).map(function (k) { return N.rooms[k]; }).sort(function (a, b) { return a.playing - b.playing || (a.name < b.name ? -1 : 1); });
  }
  function publishAd() {
    if (N.mode === 'host') BR.mqttPublish(BR.topicHallRooms(), { type: 'sketch-room', roomId: N.token, hostClientId: myId(), name: N.roomName,
      humans: N.seats.filter(function (s) { return s.on; }).length, status: playing() ? 'playing' : 'waiting' }, 0);
  }

  /* ---------- 進出房間 ---------- */
  function enter(mode, token, name) {
    reset(); N.mode = mode; N.token = token; N.roomName = name; N.phase = 'room';
    N.timer = setInterval(beat, 2000);
    BR.enterRoom(token, name); care.enter();
  }
  function create() {
    var me = myInfo();
    forget(); drop(LAST); var b = BR.newRoom(me.name); enter('host', b.token, b.name);
    N.hostId = me.id; N.seats = [Object.assign(me, { on: true, seen: 0 })]; N.joined = true;
    b.fill(N); changed(); publishAd();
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
    BR.mqttPublish(BR.topicHallRooms(), { type: 'sketch-closed', roomId: N.token, hostClientId: myId() }, 1);
  }
  function leave() {
    if (!N.mode) return;
    if (N.mode === 'host') { sayClosed(); forget(); } else toHost('bye');
    drop(LAST); reset(); BR.leaveRoom();
  }
  /* 房主重新整理：進度和每一張圖都記在自己手機，15 分鐘內可以回來 */
  function forget() {
    drop(SAVE);
    try { Object.keys(localStorage).forEach(function (k) { if (k.indexOf(PAGE) === 0) localStorage.removeItem(k); }); } catch (e) {}
  }
  function save() {
    var g = N.g && Object.assign({}, N.g, { pages: null });
    write(SAVE, { ts: Date.now(), id: myId(), token: N.token, roomName: N.roomName, seats: N.seats, who: N.who, round: N.round, rev: N.rev, time: N.time, theme: N.theme, total: N.total,
      phase: N.phase, g: g, left: N.deadline ? N.deadline - Date.now() : N.hold });
  }
  function saved() {
    var s = read(SAVE);
    return s && s.id === myId() && s.g && s.phase !== 'room' && s.phase !== 'over' && Date.now() - s.ts < KEEP ? s : null;
  }
  function savedGuest() {
    var s = read(LAST);
    return s && s.id === myId() && s.room && Date.now() - s.ts < KEEP ? s.room : null;
  }
  function resume() {
    var s = saved(); if (!s) return false;
    enter('host', s.token, s.roomName);
    N.hostId = myId(); N.joined = true;
    ['seats', 'who', 'round', 'time', 'phase', 'g'].forEach(function (k) { N[k] = s[k]; });
    N.theme = normTheme(s.theme); N.g.votes = N.g.votes || N.who.map(function () { return null; }); N.total = s.total || {}; N.rev = s.rev + 5; N.me = playerOf(myId()); N.g.pages = [];
    for (var b = 0; b < N.g.n; b++) {
      var p = read(PAGE + b + '-0');
      if (!p && N.phase !== 'pick' && N.phase !== 'draw') p = { v: 999, skip: 1 }; // 手機空間滿了沒存到：當作沒交
      N.g.pages.push(p ? [p] : []);
    }
    if (s.left) N.deadline = Date.now() + Math.max(20000, s.left); // 重新整理花掉的時間補回來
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

  /* 每 2 秒：報平安、補漏、看誰斷線、時間到了沒 */
  function beat() {
    var now = Date.now(); care.beat(now);
    if (N.mode === 'guest') {
      if (!N.joined) toHost('join', myInfo(), 0);
      else {
        toHost('ping', { need: missing() }, 0);
        if (N.mine && now - N.mine.at > 4000) { N.mine.at = now; toHost(N.mine.type, N.mine.m); } // 交了還沒收到回覆：再送一次
      }
      if (care.guest(now) && !playing()) { drop(LAST); BR.toast('房主離線了，回到大廳'); N.onChange('closed'); }
    } else if (N.mode === 'host') {
      publishAd();
      var n = care.host(now); if (n < 0) return;
      if (!playing() && N.seats.some(function (s) { return !s.on; })) { N.seats = N.seats.filter(function (s) { return s.on; }); n++; }
      if (N.seats.length > 1) toGuest('all', 'hb', { rev: N.sentRev, left: left() }, 0);
      if (n) changed();
      tick();
    }
  }
  function left() { return N.deadline ? N.deadline - Date.now() : null; }

  /* ---------- 房主 ---------- */
  function ver(p) { return !p ? 0 : p.skip ? -p.v : p.v; }
  function view() {
    var g = N.g, d = [];
    if (g) for (var i = 0; i < g.n; i++) d.push(E.done(g, i) ? 1 : 0);
    return { rev: N.rev, phase: N.phase, round: N.round, name: N.roomName, host: N.hostId, time: N.time, theme: N.theme, total: N.total, who: N.who, left: left(), dice: rolling() ? N.dice : null, roll: rolling() ? N.rollEnd - Date.now() : 0,
      seats: N.seats.map(function (s) { return { id: s.id, name: s.name, avatar: s.avatar, on: s.on }; }),
      g: g && { n: g.n, phase: g.phase, at: g.at, choices: g.choices, picks: g.picks, guesses: g.guesses, marks: g.marks, done: d, score: E.scores(g), fun: g.phase === 'over' ? E.funny(g) : g.picks.map(function () { return 0; }), ver: g.pages.map(function (b) { return [ver(b[0])]; }) } };
  }
  /* 有變動：自己馬上更新；給大家的合併起來，最快 0.4 秒一次 */
  function changed() {
    if (N.mode !== 'host') return;
    N.rev++; N.v = view().g; save(); N.onChange(); push();
  }
  function push() { // 有人漏收也走這裡：一次給大家，不要一個一個回
    if (N.sendTimer) return;
    N.sendTimer = setTimeout(function () {
      N.sendTimer = 0; N.sentAt = Date.now(); N.sentRev = N.rev;
      if (N.mode === 'host' && N.seats.length > 1) toGuest('all', 'view', { v: view() });
    }, Math.max(0, 400 - (Date.now() - N.sentAt)));
  }
  function sendPage(to, b, s) {
    if (N.seats.length < 2 || N.out.some(function (o) { return (o[0] === to || o[0] === 'all') && o[1] === b && o[2] === s; })) return;
    N.out.push([to, b, s]); if (!N.outTimer) N.outTimer = setTimeout(pump, Math.max(0, GAP - (Date.now() - N.pageAt)));
  }
  function pump() {
    N.outTimer = 0; var o = N.out.shift(); if (!o || N.mode !== 'host') return;
    var p = N.g && N.g.pages[o[1]] && N.g.pages[o[1]][o[2]];
    if (p && !p.skip) { N.pageAt = Date.now(); toGuest(o[0], 'page', { r: N.round, b: o[1], s: o[2], p: p }); }
    N.outTimer = setTimeout(pump, p && !p.skip ? GAP : 0);
  }
  /* 擲骰子抓位：房主決定結果，大家各自播 6 秒動畫，播完才開始選題目 */
  function rolling() { return N.phase === 'pick' && !!N.dice && Date.now() < N.rollEnd; }
  function skipRoll() { if (N.mode !== 'host' || !rolling()) return; N.dice = null; setClock(); changed(); }
  function setClock() {
    var sec = timed() ? E.seconds(N.time, N.phase) : 0;
    N.deadline = sec ? (rolling() ? N.rollEnd : Date.now()) + sec * 1000 + 1000 : 0;
  }
  function start() {
    if (N.mode !== 'host' || playing()) return false;
    N.seats = N.seats.filter(function (s) { return s.on; });
    if (N.seats.length < E.MIN) { changed(); return false; }
    var used = read(USED); if (!Array.isArray(used)) used = [];
    var n = N.seats.length, own = N.theme === 'home' && window.SketchBoard ? window.SketchBoard.words().map(function (x) { return x.t; }) : [], list = N.theme === 'all' ? window.DrawWords : THEMES[N.theme].words;
    var words = E.dealOwn(n, list, own, used);
    write(USED, [].concat.apply(used, words).slice(-150));
    var r = E.roll(N.seats.length); // 每一局都重新抓位；累計分數記在人身上，不受影響
    forget(); N.out = []; N.who = r.order.map(function (i) { return clean(N.seats[i]); }); N.dice = r.dice; N.rollEnd = Date.now() + ROLL; N.me = playerOf(myId()); N.round++;
    N.g = E.newGame(N.who.length, N.time, words); N.phase = 'pick'; setClock();
    changed(); publishAd(); BR.syncVoiceScope(); return true;
  }
  /* 離開的人馬上跳過；斷線的等到時間到；還在線上的再多等 10 秒讓他的圖送到 */
  function tick() {
    var g = N.g, now = Date.now(), n = 0;
    if (N.mode !== 'host' || !timed() || care.wait()) return;
    for (var i = 0; i < g.n; i++) {
      if (E.done(g, i)) continue;
      var s = seatOf(N.who[i].id), over = N.deadline && now >= N.deadline;
      if (!s || (over && (!s.on || now >= N.deadline + (N.phase === 'pick' || N.phase === 'vote' ? 2000 : GRACE)))) {
        E.skip(g, i); n++; if (N.phase === 'draw') keep(i, 0);
      }
    }
    E.advance(g);
    if (g.phase !== N.phase) { moved(); n++; }
    if (n) { changed(); after(); }
  }
  function moved() { // 換階段；整局看完就存成績、算累計
    N.phase = N.g.phase; setClock(); if (N.phase !== 'over') return;
    forget(); N.onOver(N.g, N.who); E.scores(N.g).forEach(function (n, i) { var id = N.who[i].id; N.total[id] = (N.total[id] || 0) + n; });
  }
  function after() { if (N.phase === 'over') { drop(SAVE); publishAd(); } else tick(); }
  function keep(b, s) { var p = N.g.pages[b][s]; if (p) write(PAGE + b + '-' + s, p); else drop(PAGE + b + '-' + s); }
  function hostDo(id, type, m) {
    var i = playerOf(id), g = N.g;
    if (type === 'emo') { emo(id, m.e); return true; }
    if (!g || i < 0 || m.r !== N.round || m.k !== E.stage(g)) return false;
    if (type === 'pick') { if (!(m.t == null ? E.pick(g, i, m.c) : E.own(g, i, m.t))) return false; }
    else if (type === 'submit') {
      if (!E.submit(g, i, m)) return false;
      keep(i, 0); sendPage('all', i, 0);
    }
    else if (type === 'reopen') { if (!E.reopen(g, i)) return false; keep(i, 0); }
    else if (type === 'guess') { if (!E.guess(g, i, m.t)) return false; }
    else if (type === 'judge') { if (!E.judge(g, i, m.l)) return false; }
    else if (type === 'vote') { if (!E.vote(g, i, m.b)) return false; }
    else return false;
    changed(); tick(); return true;
  }
  /* 房主專用：不等了（大家手上的馬上交出來）、公布完換下一張 */
  function hurry() {
    if (rolling()) { skipRoll(); return; }
    if (N.mode !== 'host' || !timed()) return;
    N.deadline = Date.now(); changed(); tick();
  }
  function next() {
    if (N.mode !== 'host' || !N.g || !E.next(N.g)) return;
    moved(); changed(); after();
  }
  function normTheme(t) { return Object.prototype.hasOwnProperty.call(THEMES, t) ? t : 'all'; }
  function setTheme(t) { if (N.mode === 'host' && !playing()) { N.theme = normTheme(t); changed(); } }
  function setTime(t) { if (N.mode === 'host' && !playing()) { N.time = E.normTime(t); changed(); } }

  function hostMessage(m) {
    var id = String(m.id || ''), s = seatOf(id);
    if (!id || id === myId() || id === 'all') return;
    if (m.type === 'join') {
      var info = clean(m), fresh = !s || !s.on;
      if (s) { rename(info); s.on = true; s.seen = Date.now(); }
      else {
        if (N.seats.length >= E.MAX) { toGuest(id, 'full'); return; }
        N.seats.push(Object.assign(info, { on: true, seen: Date.now() }));
        if (playerOf(id) >= 0) rename(info);
        BR.toast(info.name + ' 進來了' + (playing() && playerOf(id) < 0 ? '，下一局一起玩' : '')); BR.sfx('chat');
      }
      changed(); if (fresh) publishAd(); return;
    }
    if (!s) { if (m.type === 'ping') toGuest(id, 'again', {}, 0); return; }
    s.seen = Date.now();
    var back = !s.on; s.on = true;
    if (m.type === 'bye') {
      N.seats = N.seats.filter(function (x) { return x !== s; });
      BR.toast(s.name + ' 離開了'); changed(); tick(); return;
    }
    if (m.type === 'ping') {
      if (Array.isArray(m.need) && N.g) m.need.slice(0, 8).forEach(function (x) {
        if (Array.isArray(x) && N.g.pages[x[0]] && N.g.pages[x[0]][x[1]]) sendPage(id, x[0], x[1]);
      });
      if (back) changed(); return;
    }
    if (m.type === 'sync' || !hostDo(id, m.type, m)) push();
    if (back) changed();
  }

  /* ---------- 客人 ---------- */
  function guestMessage(m) {
    if (m.type === 'closed') { drop(LAST); BR.toast('房主關閉房間了'); N.onChange('closed'); return; }
    if (m.type === 'full') { drop(LAST); BR.toast('房間滿了（最多 ' + E.MAX + ' 個人）'); N.onChange('closed'); return; }
    var was = care.heard();
    if (m.type === 'again') { N.joined = false; toHost('join', myInfo()); }
    else if (m.type === 'hb') { if (N.joined) { if (m.rev > N.rev) toHost('sync'); else clock(m.left); } }
    else if (m.type === 'page') gotPage(m);
    else if (m.type === 'emo') { if (Array.isArray(m.l)) N.onEmo(m.l.filter(function (x) { return Array.isArray(x) && x[1] !== myId() && EMOS[x[0]]; }).slice(0, 12).map(function (x) { return EMOS[x[0]]; })); }
    else if (m.type === 'view' && gotView(m.v)) return;
    if (was) N.onChange();
  }
  function clock(ms) { N.deadline = typeof ms === 'number' && isFinite(ms) ? Date.now() + Math.min(ms, 600000) : 0; }
  function gotPage(m) {
    var p = m.p;
    if (!p || m.r !== N.round || !(m.b >= 0 && m.b < E.MAX) || m.s !== 0 || !(p.v > 0)) return;
    if (!p.d || !E.goodInk(p.d)) return;
    p = { v: p.v, d: p.d };
    N.pages[m.b + '-' + m.s] = p; delete N.lack[m.b + '-' + m.s];
    N.onChange('page');
  }
  /* 名單上有、我還沒收到的頁。剛交出去的可能還在路上，等 2.5 秒才要；正在猜的那張排最前面 */
  function missing() {
    var g = N.v, out = [], now = Date.now(); if (!g) return out;
    g.ver.forEach(function (row, b) { row.forEach(function (v, s) {
      var k = b + '-' + s, p = N.pages[k];
      if (!(v > 0) || (p && p.v === v)) { delete N.lack[k]; return; }
      if (!N.lack[k]) N.lack[k] = now;
      if (now - N.lack[k] >= 2500) out.push([b, s, (b - g.at + g.n) % g.n]);
    }); });
    return out.sort(function (x, y) { return x[2] - y[2]; }).slice(0, 8).map(function (x) { return [x[0], x[1]]; });
  }
  function goodG(g, n) {
    return !!g && g.n === n && n >= E.MIN && n <= E.MAX && g.at >= 0 && g.at < n && g.at % 1 === 0 &&
      [g.choices, g.picks, g.done, g.ver, g.score, g.fun, g.guesses, g.marks].every(function (a) { return Array.isArray(a) && a.length === n; }) &&
      g.choices.every(function (c) { return Array.isArray(c) && (c.length === 3 || c.length === 4); }) && g.ver.every(function (r) { return Array.isArray(r) && r.length === 1; }) &&
      g.guesses.concat(g.marks).every(function (r) { return Array.isArray(r) && r.length === n; });
  }
  function gotView(v) {
    if (!v || !Array.isArray(v.seats) || !Array.isArray(v.who) || (N.joined && v.rev < N.rev)) return false;
    var phase = PHASES.concat('over').indexOf(v.phase) >= 0 ? v.phase : 'room';
    if (phase !== 'room' && (!goodG(v.g, v.who.length) || v.g.phase !== phase)) return false;
    // 名單裡沒有我（還沒登記好）：先不算進房間
    if (!v.seats.some(function (s) { return s && s.id === myId(); })) return false;
    if (v.round !== N.round) { N.pages = {}; N.lack = {}; N.mine = null; }
    N.joined = true; N.rev = v.rev; N.round = v.round; N.roomName = String(v.name || '').slice(0, 16); N.phase = phase; N.time = E.normTime(v.time); N.theme = normTheme(v.theme); N.total = v.total && typeof v.total === 'object' ? v.total : {};
    N.seats = v.seats.slice(0, E.MAX).map(function (s) { return Object.assign(clean(s), { on: !!s.on }); });
    N.who = v.who.slice(0, E.MAX).map(clean); N.me = playerOf(myId()); N.v = phase === 'room' ? null : v.g; clock(v.left);
    N.dice = phase === 'pick' && v.roll > 0 && E.goodDice(v.dice, N.who.length) ? v.dice : null; N.rollEnd = N.dice ? Date.now() + Math.min(ROLL, v.roll) : 0;
    if (N.mine && (phase === 'room' || N.mine.m.k !== E.stage(N.v) || N.v.done[N.me])) N.mine = null;
    if (playing()) write(LAST, { id: myId(), ts: Date.now(), room: { roomId: N.token, hostId: N.hostId, name: N.roomName } });
    BR.syncVoiceScope(); N.onChange(); return true;
  }

  /* ---------- 兩邊共用 ---------- */
  function page(b, s) { // 那一頁；還沒收到回 null，沒交回 { skip: 1 }
    if (N.mode === 'host') return N.g && N.g.pages[b] && N.g.pages[b][s] || null;
    var v = N.v && N.v.ver[b] && N.v.ver[b][s], p = N.pages[b + '-' + s];
    return v < 0 ? { skip: 1 } : v > 0 && p && p.v === v ? p : null;
  }
  /* 我要做的動作：房主直接做，客人送給房主。沒連上回傳 false（交出去的會自動重送） */
  function act(type, extra) {
    var m = Object.assign({ r: N.round }, extra);
    if (N.v) m.k = E.stage(N.v);
    if (type === 'submit') m.v = Date.now();
    if (N.mode === 'host') return hostDo(myId(), type, m);
    if (type === 'submit' || type === 'guess' || type === 'judge' || type === 'vote') { N.mine = { type: type, m: m, at: Date.now() }; toHost(type, m); return true; }
    if (type === 'reopen') N.mine = null;
    if (!toHost(type, m)) { BR.toast('連線中，等一下再試'); return false; }
    return true;
  }
  function emo(id, e) { // 表情合併著送，免得大家一起按超過線路上限
    if (!EMOS[e]) return;
    if (id !== myId()) N.onEmo([EMOS[e]]);
    if (N.emoBox.length < 12) N.emoBox.push([e, id]);
    if (!N.emoTimer) N.emoTimer = setTimeout(function () {
      N.emoTimer = 0; var l = N.emoBox; N.emoBox = [];
      if (N.mode === 'host' && N.seats.length > 1) toGuest('all', 'emo', { l: l }, 0);
    }, 500);
  }
  document.addEventListener('visibilitychange', function () {
    if (!N.mode || document.hidden) return;
    care.back();
    beat();
  });
  window.addEventListener('pagehide', function (e) {
    if (e.persisted || !N.mode || playing()) return; // 玩到一半可能只是重新整理，等他回來
    if (N.mode !== 'host') toHost('bye'); // 房主可能只是重新整理，等他回來（等不到，客人 25 秒後會回大廳）
  });

  window.SketchNet = { state: N, EMOS: EMOS, rooms: rooms, onRoom: onRoom, create: create, join: join, leave: leave, start: start, updateMe: updateMe, act: act, rolling: rolling, skipRoll: skipRoll, page: page, hurry: hurry, next: next, setTime: setTime, setTheme: setTheme,
    saved: saved, savedGuest: savedGuest, resume: resume, online: online, playing: playing, pending: function () { return !!N.mine; },
    isHost: function () { return N.mode === 'host'; },
    onMessage: function (topic, m) {
      if (N.mode === 'host' && topic === BR.topicToHost()) hostMessage(m);
      else if (N.mode === 'guest' && (topic === BR.topicGuest(myId()) || topic === BR.topicGuest('all'))) guestMessage(m);
    },
    onConnect: function () { care.online(); if (N.mode === 'host') { changed(); beat(); } else if (N.mode === 'guest') beat(); } };
})();
