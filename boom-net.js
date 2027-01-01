/* 爆炸貓 boom-net.js — 房間、輪流、電腦代打、倒數（畫面在 boom.js，規則在 boom-engine.js；房間做法和 bluff-net.js 一樣）
   房主是裁判：只把「你自己的牌」送給你。
   房主不見時別人要能接手（app.js 的 roomHeir），所以畫面會附整局備份 b，裡面有牌堆和大家的手牌，畫面上絕對不能顯示。
   跟電腦單人玩也走這裡（mode = solo），只是不連線。
   公開連線一條每秒最多約 10 則：房主送出去的都排隊，隔 SEND 毫秒一則。 */
(function () {
  'use strict';
  var E = window.BoomEngine, BR = window.__boomBridge;
  if (!E || !BR) return;
  var ROOM = 'catmj-boom-room', SOLO = 'catmj-boom-solo', KEEP = 15 * 60000, MAX = E.MAX, SEND = 170;
  var TURN = 30000, NOPE = 4000, GIVE = 20000, PLACE = 25000, BOOM = 3600; // 出牌、喊休想、恩惠選牌、放炸彈、爆炸畫面
  var AIS = [['張飛', 'zhangfei'], ['關公', 'guangong'], ['劉備', 'liubei'], ['趙雲', 'zhaoyun'], ['孔明', 'glasses'], ['黃忠', 'uncle'], ['貂蟬', 'beauty']]; // 前四個和 engine.js 的 AI_IDENTITIES 一樣
  var N = { mode: null, rooms: {}, slow: 2, onChange: function () {}, onRooms: function () {}, onOver: function () {} }, out = [], outTimer = null;
  /* 斷線照顧（app.js 的 roomCare）：房主自己斷線或手機睡著時倒數先停，回來重新給這一步的時間 */
  var care = BR.roomCare(N, { sync: function () { toHost('sync', {}, 0); }, 
    lost: function (who) { if (N.mode === 'host' && N.phase === 'playing') { if (who) rest(); else again(); } N.onChange(); },
    away: function (s) { if (N.phase === 'playing') pause.away(s, N.g && N.g.alive[playerOf(s.id)] ? '，輪到他會停下來等' : ''); }, woke: function () { if (N.mode === 'host' && N.phase === 'playing') again(); } });
  /* 換房主（app.js 的 roomHeir，各遊戲共用）：這裡只管備份什麼、接手後從哪裡繼續 */
  var heir = BR.roomHeir(N, { game: 'boom', care: care, snap: snap, take: take, down: down, sync: function () { toHost('sync', {}, 0); }, leave: function () { N.onChange('leave'); }, hold: function () { return pause.box(); } });
  /* 輪到的人斷線就停住等他（app.js 的 roomPause，共用）；喊「休想」的那 4 秒不停 */
  var pause = BR.roomPause(N, { text: '電腦幫他玩', due: function () { return N.due; }, go: function () { plan(true); changed(); },
    step: function () { var g = N.g, p = g && N.phase === 'playing' ? E.actor(g) : -1; return N.who[p] ? { key: N.round + '/' + g.ply, ids: [N.who[p].id], full: limit(g) } : null; } });
  function limit(g) { return g.phase === 'give' ? GIVE : g.phase === 'bomb' ? PLACE : TURN; }
  function off(i) { var w = N.who[i]; return !w || w.ai ? 0 : boss() ? pause.off(w.id) : +w.off || 0; } // 0 在、1 電腦幫他玩、2 斷線了等他
  /* 自己開代打（app.js 的 roomAuto，共用）：記在 seats 的 auto，跟著備份走 */
  var auto = BR.roomAuto(N, { send: function (on) { toHost('auto', { on: on }); }, can: canAuto, turned: turned });
  function canAuto() { return N.phase === 'playing' && N.me >= 0 && !!N.v && !!N.v.alive[N.me]; }
  function turned(id) { if (N.g && E.actor(N.g) === playerOf(id)) { N.due = 0; plan(true); } changed(); }
  function snap() {
    return { ts: Date.now(), id: myId(), token: N.token, roomName: N.roomName, seats: N.seats, who: N.who, ai: N.ai, level: N.level,
      round: N.round, rev: N.rev, epoch: N.epoch, wins: N.wins, g: N.g, phase: N.phase, pause: N.pause };
  }
  var KEPT = ['seats', 'who', 'ai', 'level', 'round', 'wins', 'g', 'phase', 'pause'];
  function take(s) {
    var l = N.due ? N.due - N.lastHost : 0;
    out = []; KEPT.forEach(function (k) { N[k] = s[k]; }); N.rev = s.rev + 5; N.me = playerOf(myId()); auto.take(); N.got = null; N.told = {}; N.sent = 0; N.adAt = 0;
    pause.carry(l); if (N.phase === 'playing') stepped(); else { N.due = 0; dropOff(); changed(); }
  }
  function down() { rest(); out = []; N.g = null; N.got = null; N.told = {}; N.sent = 0; N.rev = 0; forget(ROOM); N.onChange(); knock(N.token, 0); }
  function rest() { clearTimeout(N.stepTimer); clearTimeout(N.nopeTimer); N.due = 0; }
  function again() { rest(); plan(true); changed(); }
  reset();
  function reset() {
    clearTimeout(N.stepTimer); clearTimeout(N.nopeTimer); clearInterval(N.timer); out = [];
    N.mode = null; N.phase = ''; N.token = null; N.roomName = ''; N.hostId = ''; N.seats = []; N.who = []; N.me = -1; N.ai = 0; N.level = 'normal';
    N.round = 0; N.rev = 0; N.wins = {}; N.g = null; N.v = null; N.sec = null; N.got = null; N.told = {}; N.due = 0; N.lastHost = 0; N.joined = false; N.sent = 0; N.fast = false; care.reset(); heir.reset(); pause.reset(); auto.clear();
  }
  function boss() { return N.mode === 'host' || N.mode === 'solo'; }
  function myId() { return BR.state.clientId; }
  function clean(m) { return { id: String(m.id || '').slice(0, 60), name: String(m.name || '').trim().slice(0, 10) || '家人', avatar: BR.normalizeAvatarId(m.avatar, 'handsome') }; }
  function myInfo() { return clean({ id: myId(), name: BR.state.nickname, avatar: BR.state.avatarId }); }
  function seatOf(id) { return N.seats.filter(function (s) { return s.id === id; })[0]; }
  function playerOf(id) { for (var i = 0; i < N.who.length; i++) if (N.who[i].id === id) return i; return -1; }
  function away(i) { return off(i) === 1; } // 真人走了、自己開了代打，或房主說不等了：電腦幫他玩
  function toHost(type, extra, qos) { return BR.mqttPublish(BR.topicToHost(), heir.stamp(Object.assign({ game: 'boom', type: type, id: myId() }, extra)), qos); }
  /* 房主送出的排隊送；「大家的畫面」只留最新一份 */
  function send(id, type, extra, qos) {
    if (N.mode !== 'host') return;
    if (type === 'view' || type === 'hand') out = out.filter(function (m) { return m.id !== id || m.type !== type; });
    out.push({ id: id, type: type, extra: extra, qos: qos, token: N.token }); if (!outTimer) pump();
  }
  function pump() {
    var m = out.shift(); if (!m) { outTimer = null; return; }
    post(m); outTimer = setTimeout(pump, SEND);
  }
  function post(m) { if (m.token === N.token) BR.mqttPublish(BR.topicGuest(m.id), heir.stamp(Object.assign({ game: 'boom', type: m.type }, typeof m.extra === 'function' ? m.extra() : m.extra)), m.qos); }
  function full() { return { v: pack(), b: snap() }; } // 畫面＋整局備份

  /* ---------- 大廳的房間清單 ---------- */
  function onRoom(m) {
    if (m.type === 'boom-closed') { if (N.rooms[m.roomId] && N.rooms[m.roomId].hostId === m.hostClientId) delete N.rooms[m.roomId]; }
    else if (m.type === 'boom-room' && /^[0-9a-f]{20,80}$/.test(m.roomId))
      N.rooms[m.roomId] = { roomId: m.roomId, hostId: String(m.hostClientId || ''), name: String(m.name || '').slice(0, 16) || '爆炸貓房間',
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
    BR.mqttPublish(BR.topicHallRooms(), { type: 'boom-room', roomId: N.token, hostClientId: myId(), hostName: (seatOf(myId()) || {}).name || BR.state.nickname || '', createdAt: N.roomCreatedAt || 0, name: N.roomName,
      humans: N.seats.filter(function (s) { return s.on; }).length, status: N.phase === 'playing' ? 'playing' : 'waiting' }, 0);
  }

  /* ---------- 進出 ---------- */
  function enter(mode, token, name) {
    reset(); N.adAt = 0; N.mode = mode; N.token = token; N.roomName = name; N.phase = 'room';
    N.timer = setInterval(beat, 2000); if (mode !== 'solo') { BR.enterRoom(token, name); care.enter(); heir.enter(); }
  }
  function create() {
    var me = myInfo(); var b = BR.newRoom(me.name); enter('host', b.token, b.name); N.roomCreatedAt = Date.now();
    N.hostId = me.id; N.seats = [Object.assign(me, { on: true, seen: 0 })]; N.joined = true; b.fill(N); changed();
  }
  function solo(ai, level) {
    var me = myInfo(); enter('solo', null, ''); N.hostId = me.id; N.seats = [Object.assign(me, { on: true, seen: 0 })]; N.joined = true;
    N.ai = Math.max(1, Math.min(MAX - 1, ai)); N.level = E.normLevel(level); return start();
  }
  function join(room) {
    enter('guest', room.roomId, room.name); N.hostId = room.hostId; N.lastHost = Date.now(); N.onChange(); knock(room.roomId, 0);
  }
  function knock(token, n) { // 剛訂閱時可能還沒準備好，沒進去就再敲一次
    if (N.token !== token || N.joined || n > 6) return;
    toHost('join', myInfo()); setTimeout(function () { knock(token, n + 1); }, 600);
  }
  function sayClosed() { out = []; post({ id: 'all', type: 'closed', token: N.token }); BR.mqttPublish(BR.topicHallRooms(), { type: 'boom-closed', roomId: N.token, hostClientId: myId() }, 1); }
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
      var s = JSON.parse(localStorage.getItem(isSolo ? SOLO : ROOM));
      return s && s.id === myId() && s.phase === 'playing' && s.g && s.g.n === s.who.length && s.g.hands.length === s.g.n && (isSolo || Date.now() - s.ts < KEEP) ? s : null;
    } catch (e) { return null; }
  }
  function resume(isSolo) {
    var s = saved(isSolo); if (!s) return false;
    enter(isSolo ? 'solo' : 'host', s.token, s.roomName); N.hostId = myId(); N.joined = true; N.epoch = s.epoch || 0;
    KEPT.forEach(function (k) { N[k] = s[k]; });
    N.rev = s.rev + 5; N.me = playerOf(myId()); N.seats.forEach(function (x) { x.seen = Date.now(); x.on = true; if (x.id === myId()) x.auto = false; }); // 回來就是自己玩
    if (N.g.phase === 'over') stepped(); else { plan(true); changed(); } if (!isSolo) BR.syncVoiceScope(); return true;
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
    return { rev: N.rev, phase: N.phase, round: N.round, name: N.roomName, host: N.hostId, stop: pause.held(), wins: N.wins, ai: N.ai, ms: left(),
      who: N.who.map(function (w, i) { return { id: w.id, name: w.name, avatar: w.avatar, ai: w.ai ? 1 : 0, off: off(i) }; }),
      seats: N.seats.map(function (s) { return { id: s.id, name: s.name, avatar: s.avatar, on: s.on, auto: s.auto ? 1 : 0 }; }), g: N.v };
  }
  function changed() {
    if (!boss()) return;
    N.rev++; N.v = N.g && E.view(N.g); N.sec = N.g && N.me >= 0 ? E.secret(N.g, N.me) : null;
    if (N.mode === 'host') N.seats.forEach(function (s) { var i = playerOf(s.id); if (N.g && i >= 0 && N.told[s.id] !== N.round + '/' + N.g.sv[i]) dealTo(s); }); // 手牌有變的人才送，先送牌再送畫面
    if (N.seats.length > 1) send('all', 'view', full);
    save(); publishAd(); N.onChange();
  }
  function dealTo(s) {
    var i = playerOf(s.id); if (i < 0 || !N.g || s.id === myId() || !s.on) return;
    N.told[s.id] = N.round + '/' + N.g.sv[i]; send(s.id, 'hand', { r: N.round, s: E.secret(N.g, i) });
  }
  function deal() { N.told = {}; if (N.mode === 'host') N.seats.forEach(dealTo); }
  function setRoom(o) {
    if (!boss() || N.phase === 'playing') return; if ('ai' in o) N.ai = Math.max(0, Math.min(MAX - N.seats.length, o.ai)); changed();
  }
  function start() {
    if (!boss() || N.phase === 'playing') return false;
    dropOff(); if (N.seats.length + N.ai < 2) { changed(); return false; }
    var names = N.seats.map(function (s) { return s.name; });
    N.who = N.seats.map(clean).concat(AIS.filter(function (a) { return names.indexOf(a[0]) < 0; }).slice(0, N.ai).map(function (a, i) { return { id: 'ai-' + i, name: a[0], avatar: BR.normalizeAvatarId(a[1], 'handsome'), ai: 1 }; }));
    N.me = playerOf(myId()); N.round++; N.g = E.newGame(N.who.length); N.phase = 'playing'; N.told = {}; pause.start(); N.seats.forEach(function (s) { s.auto = false; }); // 新的一局都從自己玩開始
    stepped(); BR.syncVoiceScope(); return true;
  }
  function stop() { if (!boss() || N.phase !== 'playing') return; clearTimeout(N.stepTimer); clearTimeout(N.nopeTimer); N.g = null; N.v = null; N.phase = 'room'; N.due = 0; forget(ROOM); changed(); } // 房主先結束這局
  /* 每動一步之後：算倒數、送出去、排下一步 */
  function stepped() {
    if (N.g.phase === 'over' && N.phase === 'playing') {
      N.phase = 'over'; var w = N.who[N.g.winner]; if (w) N.wins[w.id] = (N.wins[w.id] || 0) + 1;
      N.due = 0; changed(); if (N.mode === 'solo') forget(SOLO); N.onOver(E.record(N.g, N.who, Date.now())); return;
    }
    N.due = 0; plan(true); changed();
  }
  function hold(i) { return robot(i) ? N.slow * 1000 : 0; } // 電腦動作多停幾秒，讓大家看清楚（真人的動作不加）
  function lastBy(g) { var l = g.log[g.log.length - 1]; return !l ? -1 : l[1] === 'did' && l[4] === 'favor' ? l[3] : l[2]; } // 上一步是誰做的（恩惠是給牌的人）
  function humans() { return N.who.some(function (w, i) { return !w.ai && N.g.alive[i]; }); }
  function robot(i) { return !!N.who[i] && (N.who[i].ai || away(i)); }
  function level() { return N.mode === 'solo' ? N.level : 'normal'; }
  function plan(fresh) {
    clearTimeout(N.stepTimer); if (!boss() || N.phase !== 'playing' || N.lost) return;
    var g = N.g, ply = g.ply, p = E.actor(g), ms, run, still = function () { return N.g === g && g.ply === ply && N.phase === 'playing'; }, quick = !humans(), wait = function (t) { if (fresh || !N.due) N.due = Date.now() + t; return left(); };
    if (g.phase === 'boom') { ms = wait(BOOM); run = function () { E.next(g); stepped(); }; }
    else if (g.phase === 'nope') { // 不管有沒有人有「休想」都等一樣久，才不會洩漏；自己跟電腦玩、手上又沒有，就不用等
      var more = hold(g.pend.last); ms = quick ? wait(900 + more) : N.mode === 'solo' && !E.canNope(g, g.hands[N.me], N.me) ? wait(1900 + more) : wait(NOPE + more) + (N.mode === 'host' ? 500 : 0);
      run = function () { E.close(g); stepped(); }; if (fresh) robotNope(g, still, more + (quick ? 400 : 800 + Math.random() * 800));
    }
    else if (robot(p)) { N.due = 0; ms = hold(lastBy(g)) + (quick ? 700 : g.phase === 'bomb' ? 3000 : g.phase === 'give' ? 1600 : 1700 + Math.random() * 1000); run = function () { aiTurn(p); }; }
    else if (N.mode === 'solo') { N.due = 0; return; } // 自己跟電腦玩：慢慢想
    else if (pause.stuck(fresh ? 0 : N.due)) { N.due = 0; return; } // 輪到的人斷線：停住等他
    else { pause.clock(fresh, limit(g)); ms = left() + 600; run = function () { if (pause.expire()) N.stepTimer = setTimeout(function () { if (still()) { plan(); changed(); } }, 1000); else { E.auto(g, p); stepped(); } }; }
    N.stepTimer = setTimeout(function () { if (still() && !care.wait()) run(); }, ms);
  }
  function robotNope(g, still, ms) {
    clearTimeout(N.nopeTimer); var v = E.view(g), who = N.who.map(function (w, i) { return i; }).filter(function (i) { return robot(i) && E.wantNope(v, g.hands[i], i, level()); });
    if (who.length) N.nopeTimer = setTimeout(function () { if (still() && E.nope(g, who[Math.floor(Math.random() * who.length)])) stepped(); }, ms);
  }
  function aiTurn(p) {
    var g = N.g, v = E.view(g), t; if (g.phase === 'bomb') E.place(g, p, E.wherePut(v, level()));
    else if (g.phase === 'give') E.auto(g, p);
    else { t = E.think(v, E.secret(g, p), p, level()); if (t.draw || !E.play(g, p, t.cards, t.to, t.want)) E.draw(g, p); }
    stepped();
  }

  function hostDo(id, type, m) {
    var i = playerOf(id), g = N.g; if (N.phase !== 'playing' || i < 0 || m.r !== N.round || m.ply !== g.ply) return false;
    if (!(type === 'play' ? E.play(g, i, m.c, m.to, m.want) : type === 'draw' ? E.draw(g, i) : type === 'nope' ? E.nope(g, i) : type === 'give' ? E.give(g, i, m.c) : type === 'place' && E.place(g, i, m.at))) return false;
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
      if (came) plan(); changed(); dealTo(s); return;
    }
    if (!s) { if (m.type === 'ping' || m.type === 'sync') send(id, 'again', {}, 0); return; }
    came = m.type !== 'bye' && pause.heard(s); var was = s.on; s.seen = Date.now(); s.on = true;
    if (m.type === 'bye') {
      N.seats = N.seats.filter(function (x) { return x !== s; });
      BR.toast(s.name + ' 離開了' + (N.phase === 'playing' && playerOf(id) >= 0 ? '，電腦代打' : '')); plan(); changed(); return;
    }
    if (came) { plan(); changed(); } if (!was) { if (!came) changed(); dealTo(s); }
    if (m.type === 'auto') { if (!auto.hear(s, m.on)) send(id, 'view', full); return; }
    if (m.type === 'sync') { send(id, 'view', full); dealTo(s); }
    else if (m.type !== 'ping' && !hostDo(id, m.type, m)) send(id, 'view', full);
  }

  /* ---------- 客人 ---------- */
  function guestMessage(m) {
    if (heir.hear(m)) return;
    if (m.type === 'closed') { BR.toast('房主關閉房間了'); N.onChange('closed'); return; }
    if (m.type === 'full') { BR.toast('房間滿了（最多 ' + MAX + ' 個人）'); N.onChange('closed'); return; }
    var was = care.heard();
    if (m.type === 'again') { N.joined = false; toHost('join', myInfo()); }
    else if (m.type === 'beat') { if (N.joined && (m.rev > N.rev || needHand())) toHost('sync', {}, 0); }
    else if (m.type === 'hand') { if (goodHand(m.s)) { N.got = { r: m.r, s: m.s }; fit(); N.onChange(); return; } }
    else if (m.type === 'view' && gotView(m.v)) return;
    if (was) N.onChange();
  }
  function cards(a, max) { return Array.isArray(a) && a.length <= max && a.every(E.known); }
  function whole(x, a, b) { return typeof x === 'number' && x % 1 === 0 && x >= a && x <= b; }
  function goodHand(s) { return !!s && whole(s.sv, 0, 9999) && cards(s.hand, 56) && (s.peek === null || cards(s.peek, 3)) && (s.note === null || (whole(s.note.id, 0, 9999) && whole(s.note.q, -1, MAX) && (s.note.k === '' || E.known(s.note.k)))); }
  function needHand() { return N.phase === 'playing' && N.v && N.me >= 0 && (!N.sec || N.sec.sv < N.v.sv[N.me]); }
  function fit() { N.sec = N.got && N.v && N.me >= 0 && N.got.r === N.round ? N.got.s : null; }
  function goodGame(g, n) {
    var idx = function (i) { return whole(i, 0, n - 1); }, list = function (a, f) { return Array.isArray(a) && a.length === n && a.every(f); };
    return !!g && g.n === n && n >= 2 && ['play', 'nope', 'give', 'bomb', 'boom', 'over'].indexOf(g.phase) >= 0 && idx(g.turn) && whole(g.left, 0, 99) && whole(g.deck, 0, 56) && whole(g.bombs, 0, 4) && whole(g.ply, 0, 9999) &&
      list(g.cnt, function (x) { return whole(x, 0, 56); }) && list(g.alive, function (x) { return x === 0 || x === 1; }) && list(g.sv, function (x) { return whole(x, 0, 9999); }) && (g.top === '' || E.known(g.top)) && cards(g.pile, 13) && whole(g.winner, -1, n - 1) && Array.isArray(g.out) && g.out.length < n && g.out.every(idx) &&
      Array.isArray(g.log) && g.log.length <= 8 && g.log.every(function (l) { return Array.isArray(l) && whole(l[0], 0, 9999) && idx(l[2]) && whole(l[3], -1, n - 1); }) &&
      (g.phase !== 'nope' || (!!g.pend && idx(g.pend.p) && idx(g.pend.last) && whole(g.pend.to, -1, n - 1) && whole(g.pend.n, 0, 9) && cards(g.pend.cards, 5) && (g.pend.want === '' || E.known(g.pend.want)))) && (g.phase !== 'give' || (!!g.give && idx(g.give.p) && idx(g.give.to))) &&
      (g.phase !== 'over' || (idx(g.winner) && list(g.stats, function (x) { return !!x && whole(x.defused, 0, 99) && whole(x.nopes, 0, 99); })));
  }
  function gotView(v) {
    if (!v || !Array.isArray(v.seats) || !Array.isArray(v.who) || (N.joined && v.rev < N.rev) || (v.phase !== 'room' && !goodGame(v.g, v.who.length))) return false;
    if (!v.seats.some(function (s) { return s && s.id === myId(); })) return false; // 還沒登記好
    N.joined = true; N.rev = v.rev; N.round = v.round; N.roomName = String(v.name || '').slice(0, 16); N.phase = v.phase === 'playing' || v.phase === 'over' ? v.phase : 'room';
    N.seats = v.seats.slice(0, MAX).map(function (s) { return Object.assign(clean(s), { on: !!s.on, auto: !!s.auto }); });
    N.who = v.who.slice(0, MAX).map(function (w) { return Object.assign(clean(w), { ai: w.ai ? 1 : 0, off: +w.off || 0 }); });
    N.me = playerOf(myId()); N.wins = v.wins || {}; N.ai = Math.max(0, Math.min(MAX - 1, Math.floor(v.ai) || 0)); N.due = v.ms > 0 ? Date.now() + Math.min(60000, v.ms) : 0;
    N.v = N.phase === 'room' ? null : v.g; N.sent = 0; pause.read(v.stop); fit(); auto.seen(); BR.syncVoiceScope(); N.onChange(); return true;
  }
  /* 我要出牌、摸牌、喊休想：房主直接做，客人送給房主。沒送出去回傳 false */
  function act(type, extra) {
    var m = Object.assign({ r: N.round, ply: N.v && N.v.ply }, extra);
    if (boss()) return hostDo(myId(), type, m);
    if (N.sent && Date.now() - N.sent < 3000) return true;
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

  window.BoomNet = { state: N, TURN: TURN, AIS: AIS, rooms: rooms, onRoom: onRoom, create: create, solo: solo, join: join, leave: leave, start: start, stop: stop, setRoom: setRoom, updateMe: updateMe,
    act: act, saved: saved, resume: resume, needHand: needHand, forget: function () { forget(ROOM); }, left: left, boss: boss, auto: auto.mine, setAuto: auto.set, canAuto: canAuto,
    off: off,
    isHost: function () { return N.mode === 'host'; },
    setSlow: function (n) { N.slow = n; }, // 下一步開始算
    onMessage: function (topic, m) {
      if (N.mode === 'host' && topic === BR.topicToHost()) hostMessage(m);
      else if (N.mode === 'guest' && (topic === BR.topicGuest(myId()) || topic === BR.topicGuest('all'))) guestMessage(m);
    },
    onConnect: function () { care.online(); if (N.mode === 'host') { changed(); deal(); beat(); } else if (N.mode === 'guest') { if (N.joined) toHost('sync', {}, 0); beat(); } } };
})();
