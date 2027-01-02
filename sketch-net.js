/* 超級猜一猜 sketch-net.js — 連線房間（畫面在 sketch.js，規則在 sketch-engine.js）。做法和 draw-net.js 一樣，兩邊都有的毛病要一起改
   房主是裁判。畫的時候不傳，交出去才傳一整張；房主收到就轉給大家先存著，輪到那張圖時馬上看得到，沒收到的自己再要一次。
   公共 MQTT 每條連線每秒最多收 10 則，超過會被丟掉：房主的圖一張一張排隊送，進度合併著送。 */
(function () {
  'use strict';
  var E = window.SketchEngine, BR = window.__sketchBridge;
  if (!E || !BR) return;
  var SAVE = 'catmj-sketch-room', PAGE = 'catmj-sketch-pg-', LAST = 'catmj-sketch-last';
  var KEEP = 15 * 60000, ROLL = 6000, GRACE = 10000, GAP = 260, EMOS = ['😂', '👏', '❤️', '😱', '🤪', '👍'];
  var PHASES = ['pick', 'draw', 'guess', 'judge', 'reveal', 'vote', 'vote2'], THEMES = window.SketchThemes;
  var N = { mode: null, rooms: {}, onChange: function () {}, onRooms: function () {}, onEmo: function () {}, onOver: function () {} };
  /* 房主不見時別人要能接手：view 附進度備份 b（不含圖，畫面上不能顯示） */
  /* 斷線照顧（app.js 的 roomCare）：房主自己斷線或手機睡著時倒數先停，回來接著倒數，至少給 REST 秒 */
  var REST = 8000, care = BR.roomCare(N, { sync: function () { toHost('sync'); },
    lost: function (who) { if (N.mode === 'host' && playing()) { if (who) rest(Date.now()); else again(); } else if (who && N.mode === 'guest' && playing()) rest(Date.now()); /* 等房主的時候，自己的倒數也停住 */ N.onChange(); },
    away: function (s) { if (playing()) pause.away(s, playerOf(s.id) >= 0 ? '，只差他的時候會停下來等' : ''); }, woke: function (last) { if (N.mode === 'host' && playing()) { rest(last); again(); } } });
  function rest(at) { if (N.deadline) N.hold = Math.max(1, N.deadline - at); N.deadline = 0; }
  function again() { var l = N.deadline ? N.deadline - Date.now() : N.hold; N.hold = 0; N.deadline = l ? Date.now() + Math.max(REST, l) : 0; changed(); tick(); }
  /* 換房主（app.js 的 roomHeir，各遊戲共用）；大家的圖由 roomPages 保住（跟傳情畫意共用） */
  var heir = BR.roomHeir(N, { game: 'sketch', care: care, snap: snap, take: take, down: down, sync: function () { toHost('sync'); }, leave: function () { N.onChange('leave'); }, hold: function () { return pause.box(); } });
  /* 斷線就停住等他（app.js 的 roomPause，共用）：大家照做自己的，只剩斷線的人才停 */
  var pause = BR.roomPause(N, { text: '跳過他', due: function () { return N.deadline; }, go: function () { changed(); tick(); }, step: function () {
    var g = N.g; if (!g || !(timed()) || rolling()) return null;
    return { key: [N.round, N.phase, g.at].join('/'), full: E.seconds(N.time, N.phase) * 1000, ids: N.who.filter(function (_, i) { return !E.done(g, i); }).map(function (w) { return w.id; }) };
  } });
  var book = BR.roomPages(N, { toHost: function (t, m) { toHost(t, m); }, toGuest: function (id, t, m) { toGuest(id, t, m); }, good: goodPage, keep: function (b, s, p) { write(PAGE + b + '-' + s, p); }, send: function (b, s) { sendPage('all', b, s); }, changed: changed, tick: tick,
    none: function (b) { if (N.g.phase === 'guess' && N.g.at === b) { N.g.guesses[b] = N.g.guesses[b].map(function (t, i) { return i === b ? t : t || ''; }); N.g.phase = 'reveal'; moved(); } } }); // 正在猜的圖大家都沒有：不能對著白紙猜，直接公布
  var KEPT = ['seats', 'who', 'round', 'time', 'phase', 'g', 'pause'];
  function snap() {
    return { ts: Date.now(), id: myId(), token: N.token, roomName: N.roomName, seats: N.seats, who: N.who, round: N.round, rev: N.rev, epoch: N.epoch, time: N.time, theme: N.theme, total: N.total,
      phase: N.phase, g: N.g && Object.assign({}, N.g, { pages: null }), ver: N.g && vers(N.g), pause: N.pause, left: N.deadline ? N.deadline - Date.now() : N.hold };
  }
  function take(s) {
    var l = N.deadline ? N.deadline - Date.now() : N.hold, mine = N.mine, have = N.pages;
    KEPT.forEach(function (k) { N[k] = s[k]; }); N.theme = normTheme(s.theme); N.total = s.total || {}; N.rev = s.rev + 5; N.me = playerOf(myId()); N.mine = null; N.out = []; N.emoBox = []; N.hold = 0; N.sentRev = 0;
    if (!rolling()) N.dice = null;
    pause.carry(l); forget(); drop(LAST);
    if (N.g) N.g.pages = book.take(s.ver, have);
    if (!timed() || !E.seconds(N.time, N.phase)) N.deadline = 0; else if (l > 0) N.deadline = Date.now() + Math.max(20000, l); else setClock();
    if (!playing()) N.seats = N.seats.filter(function (x) { return x.on; });
    changed(); publishAd(); if (mine) hostDo(myId(), mine.type, mine.m); tick(); book.again();
  }
  function down() { // 我不是房主了：手上的圖留著；斷線時自己交的圖、答案、評分、投票再送一次（新房主那邊已經過了那一段就不會算）
    clearTimeout(N.sendTimer); clearTimeout(N.outTimer); clearTimeout(N.emoTimer); book.stop(); N.sendTimer = N.outTimer = N.emoTimer = 0;
    var g = N.g, i = N.me, p, mine = null; N.mine = null; N.pages = book.down(g);
    if (g && i >= 0) {
      if (g.phase === 'draw') { p = N.pages[i + '-0']; if (p) mine = ['submit', g.phase, { v: p.v, d: p.d }]; }
      else if (g.phase === 'guess' && g.guesses[g.at][i]) mine = ['guess', g.phase, { t: g.guesses[g.at][i] }];
      else if (g.phase === 'reveal' && g.at === i) mine = ['judge', 'judge', { l: g.marks[i] }];
      else if (g.phase === 'vote' && g.votes[i] >= 0 && g.votes[i] !== null) mine = ['vote', g.phase, { b: g.votes[i] }];
      else if (g.phase === 'vote2' && g.votes2 && g.votes2[i] >= 0 && g.votes2[i] !== null) mine = ['vote', g.phase, { b: g.votes2[i] }];
      if (mine) N.mine = { type: mine[0], m: Object.assign({ r: N.round, k: mine[1] + '/' + g.at }, mine[2]), at: 0 };
    }
    N.out = []; N.g = null; N.rev = 0; N.hold = N.deadline = 0; forget(); N.onChange(); knock(N.token, 0);
  }
  reset();
  function reset() {
    clearTimeout(N.sendTimer); clearTimeout(N.outTimer); clearTimeout(N.emoTimer); book.stop(); clearInterval(N.timer);
    N.mode = null; N.phase = ''; N.token = null; N.roomName = ''; N.hostId = ''; N.seats = []; N.who = []; N.me = -1; N.dice = null; N.rollEnd = 0; N.round = 0; N.rev = 0; N.time = 'normal'; N.theme = 'all';
    N.total = {}; N.g = null; N.v = null; N.pages = {}; N.lack = {}; N.deadline = 0; N.lastHost = 0; N.joined = false; N.hold = 0; care.reset(); heir.reset(); pause.reset(); N.mine = null; N.out = []; N.emoBox = [];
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
  function toHost(type, extra, qos) { return BR.mqttPublish(BR.topicToHost(), heir.stamp(Object.assign({ game: 'sketch', type: type, id: myId() }, extra)), qos); }
  function toGuest(id, type, extra, qos) { return BR.mqttPublish(BR.topicGuest(id), heir.stamp(Object.assign({ game: 'sketch', type: type }, extra)), qos); }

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
    if (N.mode === 'host') BR.mqttPublish(BR.topicHallRooms(), { type: 'sketch-room', roomId: N.token, hostClientId: myId(), hostName: (seatOf(myId()) || {}).name || BR.state.nickname || '', createdAt: N.roomCreatedAt || 0, name: N.roomName,
      humans: N.seats.filter(function (s) { return s.on; }).length, status: playing() ? 'playing' : 'waiting' }, 0);
  }

  /* ---------- 進出房間 ---------- */
  function enter(mode, token, name) {
    reset(); N.mode = mode; N.token = token; N.roomName = name; N.phase = 'room';
    N.timer = setInterval(beat, 2000);
    BR.enterRoom(token, name); care.enter(); heir.enter();
  }
  function create() {
    var me = myInfo();
    forget(); drop(LAST); var b = BR.newRoom(me.name); enter('host', b.token, b.name); N.roomCreatedAt = Date.now();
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
    if (N.mode === 'host') { book.flush(); if (!heir.give()) sayClosed(); forget(); } else toHost('bye');
    drop(LAST); reset(); BR.leaveRoom();
  }
  /* 房主重新整理：進度和每一張圖都記在自己手機，15 分鐘內可以回來 */
  function forget() {
    drop(SAVE);
    try { Object.keys(localStorage).forEach(function (k) { if (k.indexOf(PAGE) === 0) localStorage.removeItem(k); }); } catch (e) {}
  }
  function save() {
    write(SAVE, snap());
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
    KEPT.forEach(function (k) { N[k] = s[k]; }); N.epoch = s.epoch || 0;
    N.theme = normTheme(s.theme); N.g.votes = N.g.votes || N.who.map(function () { return null; }); N.g.votes2 = N.g.votes2 || N.who.map(function () { return null; }); N.total = s.total || {}; N.rev = s.rev + 5; N.me = playerOf(myId()); N.g.pages = [];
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
      if (care.guest(now) && !playing() && !heir.can()) { drop(LAST); BR.toast('房主離線了，回到大廳'); N.onChange('closed'); }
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
  function vers(g) { return g.pages.map(function (b) { return [ver(b[0])]; }); }
  function view() {
    var g = N.g, d = [];
    if (g) for (var i = 0; i < g.n; i++) d.push(E.done(g, i) ? 1 : 0);
    return { rev: N.rev, phase: N.phase, round: N.round, name: N.roomName, host: N.hostId, stop: pause.held(), time: N.time, theme: N.theme, total: N.total, who: N.who, left: left(), dice: rolling() ? N.dice : null, roll: rolling() ? N.rollEnd - Date.now() : 0,
      seats: N.seats.map(function (s) { return { id: s.id, name: s.name, avatar: s.avatar, on: s.on }; }),
      g: g && { n: g.n, phase: g.phase, at: g.at, choices: g.choices, picks: g.picks, guesses: g.guesses, marks: g.marks, done: d, score: E.scores(g), fun: g.phase === 'over' ? E.funny(g) : g.picks.map(function () { return 0; }), art: g.phase === 'over' ? E.art(g) : g.picks.map(function () { return 0; }), ver: vers(g) } };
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
      if (N.mode === 'host' && N.seats.length > 1) toGuest('all', 'view', { v: view(), b: snap() });
    }, Math.max(0, 400 - (Date.now() - N.sentAt)));
  }
  function sendPage(to, b, s) {
    if (N.seats.length < 2 || N.out.some(function (o) { return (o[0] === to || o[0] === 'all') && o[1] === b && o[2] === s; })) return;
    N.out.push([to, b, s]); if (!N.outTimer) N.outTimer = setTimeout(pump, Math.max(0, GAP - (Date.now() - N.pageAt)));
  }
  function pump() {
    N.outTimer = 0; var o = N.out.shift(); if (!o || N.mode !== 'host') return;
    var p = N.g && N.g.pages[o[1]] && N.g.pages[o[1]][o[2]];
    if (p && p.d) { N.pageAt = Date.now(); toGuest(o[0], 'page', { r: N.round, b: o[1], s: o[2], p: p }); }
    N.outTimer = setTimeout(pump, p && p.d ? GAP : 0);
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
    var n = N.seats.length, own = N.theme === 'home' && window.SketchBoard ? window.SketchBoard.words().map(function (x) { return x.t; }) : [], list = N.theme === 'all' ? window.DrawWords : THEMES[N.theme].words;
    var words = E.dealOwn(n, list, own, book.used());
    book.remember(words);
    var r = E.roll(N.seats.length); // 每一局都重新抓位；累計分數記在人身上，不受影響
    pause.start(); forget(); N.out = []; N.who = r.order.map(function (i) { return clean(N.seats[i]); }); N.dice = r.dice; N.rollEnd = Date.now() + ROLL; N.me = playerOf(myId()); N.round++;
    N.g = E.newGame(N.who.length, N.time, words); N.phase = 'pick'; setClock();
    changed(); publishAd(); BR.syncVoiceScope(); return true;
  }
  /* 離開的馬上跳過；房主說不等了的，等別人都好了就跳過；時間到了，在線上的再多等 10 秒讓他的圖送到；只剩斷線的人就停住等他（不限時也一樣） */
  function tick() {
    var g = N.g, now = Date.now(), n = 0, busy;
    if (N.mode !== 'host' || !timed() || care.wait()) return;
    busy = pause.left().length; // 還有別人在做：「不等了」的人先留著，他趕回來還能交
    for (var i = 0; i < g.n; i++) {
      if (E.done(g, i)) continue;
      var id = N.who[i].id, over = N.deadline && now >= N.deadline;
      if (!seatOf(id) || (!busy && pause.off(id) === 1) || (over && online(i) && !pause.quiet(id) && (now >= N.deadline + (N.phase === 'pick' || N.phase === 'vote' || N.phase === 'vote2' ? 2000 : GRACE)))) {
        E.skip(g, i); n++; if (N.phase === 'draw') keep(i, 0);
      }
    }
    E.advance(g);
    if (g.phase !== N.phase) { moved(); n++; }
    if (n) { changed(); after(); return; }
    if (pause.stuck(N.deadline)) { if (N.deadline) { N.deadline = 0; changed(); } }
    else if (!N.deadline && pause.step() && pause.step().full) { N.deadline = now + (pause.pick() || pause.step().full); changed(); } // 停過又有人在做：要有倒數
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
    pause.skip(true); N.deadline = Date.now(); changed(); tick();
  }
  function next() {
    if (N.mode !== 'host' || !N.g || !E.next(N.g)) return;
    moved(); changed(); after();
  }
  function normTheme(t) { return Object.prototype.hasOwnProperty.call(THEMES, t) ? t : 'all'; }
  function setTheme(t) { if (N.mode === 'host' && !playing()) { N.theme = normTheme(t); changed(); } }
  function setTime(t) { if (N.mode === 'host' && !playing()) { N.time = E.normTime(t); changed(); } }

  /* 斷線的人回來了：接著數他剩下的時間 */
  function returned() { var t = pause.pick(); if (t) { N.deadline = Math.max(N.deadline, Date.now() + t); changed(); } tick(); }
  function hostMessage(m) {
    if (heir.hostHear(m)) return;
    var id = String(m.id || ''), s = seatOf(id);
    if (!id || id === myId() || id === 'all') return;
    if (m.type === 'join') {
      var info = clean(m), fresh = !s || !s.on, came = !!s && pause.heard(s, true);
      if (s) { rename(info); s.on = true; s.seen = Date.now(); }
      else {
        if (N.seats.length >= E.MAX) { toGuest(id, 'full'); return; }
        N.seats.push(Object.assign(info, { on: true, seen: Date.now() }));
        if (playerOf(id) >= 0) rename(info);
        BR.toast(info.name + ' 進來了' + (playing() && playerOf(id) < 0 ? '，下一局一起玩' : '')); BR.sfx('chat');
      }
      changed(); if (came) returned(); if (fresh) { publishAd(); book.again(); } return;
    }
    if (!s) { if (m.type === 'ping') toGuest(id, 'again', {}, 0); return; }
    var came = m.type !== 'bye' && pause.heard(s); s.seen = Date.now();
    var back = !s.on; s.on = true;
    if (m.type === 'bye') {
      N.seats = N.seats.filter(function (x) { return x !== s; });
      BR.toast(s.name + ' 離開了'); changed(); tick(); return;
    }
    if (back) book.again(); if (came) returned();
    if (m.type === 'page') { book.found(m); return; }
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
    if (heir.hear(m)) return;
    if (m.type === 'closed') { drop(LAST); BR.toast('房主關閉房間了'); N.onChange('closed'); return; }
    if (m.type === 'full') { drop(LAST); BR.toast('房間滿了（最多 ' + E.MAX + ' 個人）'); N.onChange('closed'); return; }
    var was = care.heard();
    if (m.type === 'again') { N.joined = false; toHost('join', myInfo()); }
    else if (m.type === 'hb') { if (N.joined) { if (m.rev > N.rev) toHost('sync'); else clock(m.left); } }
    else if (m.type === 'page') gotPage(m);
    else if (m.type === 'lack') book.lack(m);
    else if (m.type === 'emo') { if (Array.isArray(m.l)) N.onEmo(m.l.filter(function (x) { return Array.isArray(x) && x[1] !== myId() && EMOS[x[0]]; }).slice(0, 12).map(function (x) { return EMOS[x[0]]; })); }
    else if (m.type === 'view' && gotView(m.v)) return;
    if (was) N.onChange();
  }
  function clock(ms) { N.hold = 0; N.deadline = typeof ms === 'number' && isFinite(ms) ? Date.now() + Math.min(ms, 600000) : 0; }
  function goodPage(p) { return p && p.v > 0 && p.d && E.goodInk(p.d) ? { v: p.v, d: p.d } : null; }
  function gotPage(m) {
    var p = goodPage(m.p);
    if (!p || m.r !== N.round || !(m.b >= 0 && m.b < E.MAX) || m.s !== 0) return;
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
      [g.choices, g.picks, g.done, g.ver, g.score, g.fun, g.art, g.guesses, g.marks].every(function (a) { return Array.isArray(a) && a.length === n; }) &&
      g.choices.every(function (c) { return Array.isArray(c) && (c.length === 3 || c.length === 4); }) && g.ver.every(function (r) { return Array.isArray(r) && r.length === 1; }) &&
      g.guesses.concat(g.marks).every(function (r) { return Array.isArray(r) && r.length === n; });
  }
  function gotView(v) {
    if (!v || !Array.isArray(v.seats) || !Array.isArray(v.who) || (N.joined && v.rev < N.rev)) return false;
    var phase = PHASES.concat('over').indexOf(v.phase) >= 0 ? v.phase : 'room';
    if (phase !== 'room' && (!goodG(v.g, v.who.length) || v.g.phase !== phase)) return false;
    // 名單裡沒有我（還沒登記好）：先不算進房間
    if (!v.seats.some(function (s) { return s && s.id === myId(); })) return false;
    if (v.round !== N.round) { N.pages = {}; N.lack = {}; N.mine = null; if (phase !== 'room') book.remember(v.g.choices); }
    N.joined = true; N.rev = v.rev; N.round = v.round; N.roomName = String(v.name || '').slice(0, 16); N.phase = phase; N.time = E.normTime(v.time); N.theme = normTheme(v.theme); N.total = v.total && typeof v.total === 'object' ? v.total : {};
    N.seats = v.seats.slice(0, E.MAX).map(function (s) { return Object.assign(clean(s), { on: !!s.on }); });
    N.who = v.who.slice(0, E.MAX).map(clean); N.me = playerOf(myId()); N.v = phase === 'room' ? null : v.g; pause.read(v.stop); clock(v.left);
    N.dice = phase === 'pick' && v.roll > 0 && E.goodDice(v.dice, N.who.length) ? v.dice : null; N.rollEnd = N.dice ? Date.now() + Math.min(ROLL, v.roll) : 0;
    if (N.mine && N.mine.type === 'submit' && N.v) book.own(N.me, 0, N.mine.m); // 自己也留一份，換房主時才不會不見
    if (N.mine && (phase === 'room' || N.mine.m.k !== E.stage(N.v) || N.v.done[N.me])) N.mine = null;
    if (playing()) write(LAST, { id: myId(), ts: Date.now(), room: { roomId: N.token, hostId: N.hostId, name: N.roomName } });
    BR.syncVoiceScope(); N.onChange(); return true;
  }

  /* ---------- 兩邊共用 ---------- */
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

  window.SketchNet = { state: N, EMOS: EMOS, rooms: rooms, onRoom: onRoom, create: create, join: join, leave: leave, start: start, updateMe: updateMe, act: act, rolling: rolling, skipRoll: skipRoll, page: book.page, hurry: hurry, next: next, setTime: setTime, setTheme: setTheme,
    saved: saved, savedGuest: savedGuest, resume: resume, online: online, playing: playing, pending: function () { return !!N.mine; },
    isHost: function () { return N.mode === 'host'; },
    onMessage: function (topic, m) {
      if (N.mode === 'host' && topic === BR.topicToHost()) hostMessage(m);
      else if (N.mode === 'guest' && (topic === BR.topicGuest(myId()) || topic === BR.topicGuest('all'))) guestMessage(m);
    },
    onConnect: function () { care.online(); if (N.mode === 'host') { changed(); beat(); } else if (N.mode === 'guest') beat(); } };
})();
