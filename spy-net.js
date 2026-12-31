/* 誰是臥底 spy-net.js — 房間、發詞、輪流、投票、倒數、我們家的題目（畫面在 spy.js，規則在 spy-engine.js）
   房主是裁判：每個人只收得到自己的詞，結束才公布。
   房主不見時別人要能接手（app.js 的 roomHeir），所以畫面會附整局備份 b，裡面有兩個詞和誰是臥底，畫面上絕對不能顯示。
   公開連線一條每秒最多約 10 則：房主送出去的都排隊，隔 SEND 毫秒一則。 */
(function () {
  'use strict';
  var E = window.SpyEngine, W = window.SpyWords, BR = window.__spyBridge, LB = window.MJLeaderboard;
  if (!E || !W || !BR) return;
  var ROOM = 'catmj-spy-room', USED = 'catmj-spy-used', OWN = 'catmj-spy-words', KEEP = 15 * 60000, MAX = E.MAX, SEND = 170;
  var TALK = 60000, VOTE = 45000, SHOW = 12000, SKIP = 3000, GUESS = 60000, JUDGE = 60000, WAITSPY = 60000, MINGIVE = 15000;
  var N = { mode: null, rooms: {}, onChange: function () {}, onRooms: function () {}, onOver: function () {} }, out = [], outTimer = null, own = read(OWN, {});
  /* 斷線照顧（app.js 的 roomCare）：房主自己斷線或手機睡著時倒數先停，回來重新給這一步的時間 */
  var care = BR.roomCare(N, { sync: function () { toHost('sync', {}, 0); },
    lost: function (who) { if (boss() && N.phase === 'playing') { if (who) { saveLeft(); rest(); } else again(); } N.onChange(); },
    away: function (s) { if (N.phase === 'playing') BR.toast(s.name + ' 斷線了'); }, woke: function () { if (boss() && N.phase === 'playing') again(); } });
  /* 換房主（app.js 的 roomHeir，各遊戲共用）：這裡只管備份什麼、接手後從哪裡繼續 */
  var heir = BR.roomHeir(N, { game: 'spy', care: care, snap: snap, take: take, down: down, sync: function () { toHost('sync', {}, 0); }, leave: function () { N.onChange('leave'); } });
  function snap() { return { ts: Date.now(), id: myId(), token: N.token, roomName: N.roomName, seats: N.seats, who: N.who, theme: N.theme, game: N.game, rev: N.rev, epoch: N.epoch, score: N.score, g: N.g, phase: N.phase, dueAt: N.due, spyWait: !!N.spyWait, guessLeft: N.guessLeft || 0 }; } // 猜詞/認定進度都在 g 裡，換房主接著走
  var KEPT = ['seats', 'who', 'theme', 'game', 'score', 'g', 'phase'];
  function take(s) {
    out = []; KEPT.forEach(function (k) { N[k] = s[k]; }); N.rev = s.rev + 5; N.me = playerOf(myId()); N.got = null; N.sent = ''; N.adAt = 0; loadWords();
    N.spyWait = !!s.spyWait; N.guessLeft = s.guessLeft || 0; N.resumeMs = s.dueAt ? Math.max(MINGIVE, Math.min(GUESS, s.dueAt - Date.now())) : 0; // 倒數接續剩餘，最少 15 秒
    if (N.phase === 'playing') { played(N.g.words); step(); deal(); } else { N.due = 0; dropOff(); changed(); }
  }
  function down() { rest(); out = []; N.spyWait = false; N.guessLeft = 0; N.resumeMs = 0; N.g = null; N.word = ''; N.got = null; N.sent = ''; N.rev = 0; forget(); N.onChange(); knock(N.token, 0); }
  /* 玩過的題目每支手機都記：換誰當房主都不會馬上抽到一樣的 */
  function played(pair) { var used = read(USED, []), k = E.key(pair); if (!Array.isArray(used)) used = []; if (used[used.length - 1] !== k) write(USED, used.concat(k).slice(-150)); }
  function rest() { clearTimeout(N.stepTimer); N.due = 0; }
  function saveLeft() { if (N.g && (N.g.phase === 'guess' || N.g.phase === 'judge') && !N.spyWait) N.resumeMs = Math.max(MINGIVE, Math.min(GUESS, left())); }
  function again() { rest(); plan(true); changed(); }
  reset();
  function read(k, d) { try { var v = JSON.parse(localStorage.getItem(k)); return v && typeof v === 'object' ? v : d; } catch (e) { return d; } }
  function write(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function reset() {
    clearTimeout(N.stepTimer); clearInterval(N.timer); out = [];
    N.mode = null; N.phase = ''; N.token = null; N.roomName = ''; N.hostId = ''; N.seats = []; N.who = []; N.me = -1; N.theme = 'all';
    N.game = 0; N.rev = 0; N.score = {}; N.g = null; N.v = null; N.word = ''; N.got = null; N.due = 0; N.spyWait = false; N.guessLeft = 0; N.resumeMs = 0; N.wait = 0; N.lastHost = 0; N.joined = false; N.sent = ''; N.sentAt = 0; N.myVote = null; care.reset(); heir.reset();
  }
  function boss() { return N.mode === 'host'; }
  function myId() { return BR.state.clientId; }
  function clean(m) { return { id: String(m.id || '').slice(0, 60), name: String(m.name || '').trim().slice(0, 10) || '家人', avatar: BR.normalizeAvatarId(m.avatar, 'handsome') }; }
  function myInfo() { return clean({ id: myId(), name: BR.state.nickname, avatar: BR.state.avatarId }); }
  function seatOf(id) { return N.seats.filter(function (s) { return s.id === id; })[0]; }
  function playerOf(id) { for (var i = 0; i < N.who.length; i++) if (N.who[i].id === id) return i; return -1; }
  function away(i) { var w = N.who[i], s = w && seatOf(w.id); return !!w && (!s || !s.on); }
  function toHost(type, extra, qos) { return BR.mqttPublish(BR.topicToHost(), heir.stamp(Object.assign({ game: 'spy', type: type, id: myId() }, extra)), qos); }
  function send(id, type, extra, qos) {
    if (!boss()) return;
    if (type === 'view' || type === 'word') out = out.filter(function (m) { return m.id !== id || m.type !== type; });
    out.push({ id: id, type: type, extra: extra, qos: qos, token: N.token }); if (!outTimer) pump();
  }
  function pump() { var m = out.shift(); if (!m) { outTimer = null; return; } post(m); outTimer = setTimeout(pump, SEND); }
  function post(m) { if (m.token === N.token) BR.mqttPublish(BR.topicGuest(m.id), heir.stamp(Object.assign({ game: 'spy', type: m.type }, typeof m.extra === 'function' ? m.extra() : m.extra)), m.qos); }
  function full() { return { v: pack(), b: snap() }; } // 畫面＋整局備份

  /* ---------- 大廳的房間清單 ---------- */
  function onRoom(m) {
    if (m.type === 'spy-closed') { if (N.rooms[m.roomId] && N.rooms[m.roomId].hostId === m.hostClientId) delete N.rooms[m.roomId]; }
    else if (m.type === 'spy-room' && /^[0-9a-f]{20,80}$/.test(m.roomId))
      N.rooms[m.roomId] = { roomId: m.roomId, hostId: String(m.hostClientId || ''), name: String(m.name || '').slice(0, 16) || '臥底房間',
        humans: Math.max(1, Math.min(MAX, Math.floor(m.humans) || 1)), playing: m.status === 'playing', ts: Date.now() };
    N.onRooms();
  }
  function rooms() {
    var now = Date.now(); Object.keys(N.rooms).forEach(function (k) { if (now - N.rooms[k].ts > 12000) delete N.rooms[k]; });
    return Object.keys(N.rooms).map(function (k) { return N.rooms[k]; }).sort(function (a, b) { return a.playing - b.playing || (a.name < b.name ? -1 : 1); });
  }
  function publishAd() {
    var now = Date.now(); if (!boss() || now - (N.adAt || 0) < 1500) return; N.adAt = now;
    BR.mqttPublish(BR.topicHallRooms(), { type: 'spy-room', roomId: N.token, hostClientId: myId(), name: N.roomName, humans: N.seats.filter(function (s) { return s.on; }).length, status: N.phase === 'playing' ? 'playing' : 'waiting' }, 0);
  }

  /* ---------- 進出 ---------- */
  function enter(mode, token, name) { reset(); N.adAt = 0; N.mode = mode; N.token = token; N.roomName = name; N.phase = 'room'; N.timer = setInterval(beat, 2000); BR.enterRoom(token, name); care.enter(); heir.enter(); }
  function create() {
    var me = myInfo(); var b = BR.newRoom(me.name); enter('host', b.token, b.name);
    N.hostId = me.id; N.seats = [Object.assign(me, { on: true, seen: 0 })]; N.joined = true; b.fill(N); changed(); loadWords();
  }
  function join(room) { enter('guest', room.roomId, room.name); N.hostId = room.hostId; N.lastHost = Date.now(); N.onChange(); knock(room.roomId, 0); }
  function knock(token, n) { if (N.token !== token || N.joined || n > 6) return; toHost('join', myInfo()); setTimeout(function () { knock(token, n + 1); }, 600); }
  function sayClosed() { out = []; post({ id: 'all', type: 'closed', token: N.token }); BR.mqttPublish(BR.topicHallRooms(), { type: 'spy-closed', roomId: N.token, hostClientId: myId() }, 1); }
  function leave() { if (!N.mode) return; if (boss()) { if (!heir.give()) sayClosed(); out = []; forget(); } else toHost('bye'); reset(); BR.leaveRoom(); }
  function forget() { try { localStorage.removeItem(ROOM); } catch (e) {} }
  function save() { write(ROOM, snap()); }
  function saved() { var s = read(ROOM, null); return s && s.id === myId() && s.phase === 'playing' && s.g && Array.isArray(s.who) && s.g.n === s.who.length && Date.now() - s.ts < KEEP ? s : null; }
  function resume() {
    var s = saved(); if (!s) return false; enter('host', s.token, s.roomName); N.hostId = myId(); N.joined = true; N.epoch = s.epoch || 0;
    KEPT.forEach(function (k) { N[k] = s[k]; });
    N.rev = s.rev + 5; N.me = playerOf(myId()); N.seats.forEach(function (x) { x.seen = Date.now(); x.on = true; }); loadWords();
    N.spyWait = !!s.spyWait; N.guessLeft = s.guessLeft || 0; N.resumeMs = s.dueAt ? Math.max(MINGIVE, Math.min(GUESS, s.dueAt - Date.now())) : 0; step(); deal(); BR.syncVoiceScope(); return true;
  }
  function updateMe() { if (N.mode === 'guest') toHost('join', myInfo()); else if (boss()) { rename(myInfo()); changed(); } }
  function rename(info) { Object.assign(seatOf(info.id), info); N.who.forEach(function (w) { if (w.id === info.id) Object.assign(w, info); }); }
  function beat() { // 每 2 秒：報平安、補漏、看誰斷線
    var now = Date.now(); care.beat(now);
    if (N.mode === 'guest') {
      toHost(N.joined ? 'ping' : 'join', N.joined ? {} : myInfo(), 0);
      if (care.guest(now) && N.phase !== 'playing' && !heir.can()) { BR.toast('房主離線了，回到大廳'); N.onChange('closed'); }
    } else if (boss()) {
      publishAd(); var n = care.host(now); if (n < 0) return;
      if (N.phase !== 'playing' && N.seats.some(function (s) { return !s.on; })) { dropOff(); n++; }
      if (N.phase === 'playing' && N.g && (N.g.phase === 'guess' || N.g.phase === 'judge') && checkDrop()) return;
      if (n) { changed(); plan(); } else if (N.seats.length > 1 && !out.length) send('all', 'beat', { rev: N.rev }, 0);
    }
  }
  function dropOff() { N.seats = N.seats.filter(function (s) { return s.on; }); }

  /* ---------- 房主 ---------- */
  function left() { return N.due ? Math.max(0, N.due - Date.now()) : 0; }
  function pack() {
    return { rev: N.rev, phase: N.phase, game: N.game, name: N.roomName, host: N.hostId, score: N.score, theme: N.theme, ms: left(),
      wait: N.spyWait ? 1 : 0, who: N.who.map(function (w, i) { return { id: w.id, name: w.name, avatar: w.avatar, off: away(i) ? 1 : 0 }; }), seats: N.seats.map(function (s) { return { id: s.id, name: s.name, avatar: s.avatar, on: s.on }; }), g: N.v };
  }
  function changed() {
    if (!boss()) return; N.wait = N.spyWait ? 1 : 0; N.rev++; N.v = N.g && E.view(N.g); N.word = N.g && N.me >= 0 ? E.word(N.g, N.me) : ''; N.myVote = N.g && N.me >= 0 && N.g.votes[N.me] >= 0 ? N.g.votes[N.me] : null;
    if (N.seats.length > 1) send('all', 'view', full); save(); publishAd(); N.onChange();
  }
  function dealTo(s) { var i = playerOf(s.id); if (i < 0 || !N.g || s.id === myId() || !s.on) return; send(s.id, 'word', { r: N.game, w: E.word(N.g, i) }); }
  function deal() { N.seats.forEach(dealTo); }
  function setTheme(t) { if (boss() && N.phase !== 'playing' && W[t]) { N.theme = t; changed(); } }
  /* 自己寫的題目自己知道答案，所以寫的人在玩的時候不抽他那幾題 */
  function homePairs() { var names = N.seats.map(function (s) { return s.name; }); return words().filter(function (p) { return names.indexOf(p.by) < 0; }).map(function (p) { return [p.a, p.b]; }); }
  function start() {
    if (!boss() || N.phase === 'playing') return false; dropOff(); if (N.seats.length < E.MIN) { changed(); return false; }
    var list = N.theme === 'home' ? homePairs() : W[N.theme].pairs, used = read(USED, []), pair; if (!Array.isArray(used)) used = [];
    if (!list.length) { BR.toast('沒有能用的「我們家」題目，這局先用綜合題'); list = W.all.pairs; }
    pair = E.pick(list, used); played(pair);
    N.who = N.seats.map(clean); N.me = playerOf(myId()); N.game++; N.g = E.newGame(N.who.length, pair); N.phase = 'playing'; step(); deal(); BR.syncVoiceScope(); return true;
  }
  function stop() { if (!boss() || N.phase !== 'playing') return; clearTimeout(N.stepTimer); N.g = null; N.v = null; N.word = ''; N.phase = 'room'; N.due = 0; forget(); changed(); }
  function step() { // 換到下一步
    clearTimeout(N.stepTimer); N.due = 0;
    if (N.g.phase === 'over') { N.spyWait = false; N.phase = 'over'; E.points(N.g).forEach(function (p, i) { var id = N.who[i].id; N.score[id] = (N.score[id] || 0) + p; }); changed(); N.onOver(E.record(N.g, N.who, Date.now())); return; }
    plan(true); changed();
  }
  function plan(fresh) {
    clearTimeout(N.stepTimer); if (!boss() || N.phase !== 'playing' || N.lost) return; var g = N.g, ply = g.ply, run, gone = false;
    if (g.phase === 'talk') { var p = E.speaker(g); gone = away(p); run = function () { E.said(g, p); step(); }; }
    else if (g.phase === 'vote') { if (E.living(g).some(function (i) { return !away(i); }) && !waiting().length) { E.close(g); step(); return; } run = function () { E.close(g); step(); }; }
    else if (g.phase === 'guess') {
      if (spyGone() && !N.spyWait) { enterSpyWait(); return; }
      if (N.spyWait && !spyGone()) { N.spyWait = false; N.resumeMs = Math.max(MINGIVE, Math.min(GUESS, N.guessLeft || GUESS)); fresh = true; }
      run = function () { E.guessTimeout(g); step(); };
    }
    else if (g.phase === 'judge') { if (judgeDoneAll()) { E.judgeClose(g); step(); return; } run = function () { E.judgeClose(g); step(); }; }
    else run = goOn;
    if (fresh || !N.due) {
      var ms = g.phase === 'talk' ? TALK : g.phase === 'vote' ? VOTE : g.phase === 'guess' ? (N.spyWait ? WAITSPY : GUESS) : g.phase === 'judge' ? JUDGE : SHOW;
      if ((g.phase === 'guess' || g.phase === 'judge') && N.resumeMs) { ms = N.resumeMs; N.resumeMs = 0; }
      N.due = Date.now() + ms;
    }
    if (gone) N.due = Math.min(N.due, Date.now() + SKIP); // 不在的人：跳過
    N.stepTimer = setTimeout(function () { if (N.g === g && g.ply === ply && N.phase === 'playing' && !care.wait()) run(); }, left() + (g.phase === 'vote' || g.phase === 'guess' || g.phase === 'judge' ? 800 : 200));
  }
  function spySeat() { var w = N.who[N.g.spy]; return w && seatOf(w.id); }
  function spyGone() { var s = spySeat(); return !!s && s.id !== myId() && (!s.on || Date.now() - (s.seen || 0) > 8000); } // 臥底沒聲音超過 8 秒當斷線（房主自己是臥底不算）
  function enterSpyWait() { // 臥底還沒送答案就斷線：暫停猜詞倒數，等他回來最多 60 秒
    var s = spySeat(), stale = s && s.seen ? Math.max(0, Date.now() - s.seen) : 0;
    N.guessLeft = Math.max(MINGIVE, Math.min(GUESS, left() + stale)); N.spyWait = true; N.resumeMs = 0; N.due = 0; plan(true); changed();
  }
  function checkDrop() { // beat 每 2 秒看：臥底斷了/回來了、平民認定投完了沒；有處理就回 true
    var g = N.g;
    if (g.phase === 'guess' && spySeat() && spySeat().id !== myId() && spyGone() !== !!N.spyWait) { plan(); changed(); return true; }
    if (g.phase === 'judge' && judgeDoneAll()) { E.judgeClose(g); step(); return true; }
    return false;
  }
  function judgeWaiting() { return N.who.map(function (_, i) { return i; }).filter(function (i) { return i !== N.g.spy && N.g.judge[i] < 0 && !away(i); }); }
  function judgeDoneAll() { // 在線平民都投完就提早結算；一個在線平民都沒有就等時間到
    var online = N.who.filter(function (_, i) { return i !== N.g.spy && !away(i); }).length;
    return online > 0 && !judgeWaiting().length;
  }
  function waiting() { var g = N.g; return E.living(g).filter(function (i) { return g.votes[i] < 0 && !away(i) && g.cands.some(function (c) { return c !== i; }); }); }
  function goOn() { E.next(N.g); step(); }
  function skip() { // 房主按下一步：看完結果，或講的人忘了按
    if (!boss() || N.phase !== 'playing') return; if (N.g.phase === 'show') goOn(); else if (N.g.phase === 'talk') { E.said(N.g, E.speaker(N.g)); step(); }
  }
  function hostDo(id, type, m) {
    var i = playerOf(id), g = N.g; if (N.phase !== 'playing' || i < 0 || m.r !== N.game || m.ply !== g.ply) return false;
    if (type === 'said') { if (!E.said(g, i)) return false; step(); return true; }
    if (type === 'guess') { if (!E.guessWord(g, i, m.text)) return false; N.spyWait = false; step(); return true; }
    if (type === 'judge') { if (!E.judgeVote(g, i, m.ok)) return false; if (judgeDoneAll()) { E.judgeClose(g); step(); } else { changed(); plan(); } return true; }
    if (type !== 'vote' || !E.vote(g, i, m.to)) return false;
    if (!waiting().length) { E.close(g); step(); } else changed(); return true;
  }
  function hostMessage(m) {
    if (heir.hostHear(m)) return;
    var id = String(m.id || ''), s = seatOf(id); if (!id || id === myId()) return;
    if (m.type === 'join') {
      var info = clean(m);
      if (s) { rename(info); s.on = true; s.seen = Date.now(); }
      else { if (N.seats.length >= MAX) { send(id, 'full'); return; } s = Object.assign(info, { on: true, seen: Date.now() }); N.seats.push(s); BR.toast(info.name + ' 進來了' + (N.phase === 'playing' && playerOf(id) < 0 ? '，先觀戰' : '')); BR.sfx('chat'); }
      back(id); changed(); dealTo(s); return;
    }
    if (!s) { if (m.type === 'ping' || m.type === 'sync') send(id, 'again', {}, 0); return; }
    s.seen = Date.now(); var was = s.on; s.on = true;
    if (m.type === 'bye') { N.seats = N.seats.filter(function (x) { return x !== s; }); BR.toast(s.name + ' 離開了'); changed(); plan(); return; }
    if (!was) { back(id); changed(); dealTo(s); }
    if (m.type === 'sync') { send(id, 'view', full); dealTo(s); }
    else if (m.type !== 'ping' && !hostDo(id, m.type, m)) send(id, 'view', full);
  }
  function back(id) {
    if (N.phase !== 'playing' || !N.g) return;
    if (N.g.phase === 'talk' && E.speaker(N.g) === playerOf(id) && left() <= SKIP) plan(true); // 輪到的人回來了：重新給時間
    else if (N.g.phase === 'guess' && playerOf(id) === N.g.spy && N.spyWait) { plan(); changed(); } // 臥底回來：接續猜詞倒數
    else if (N.g.phase === 'judge') plan(); // 平民回來可以補投；投完就結算
  }

  /* ---------- 客人 ---------- */
  function guestMessage(m) {
    if (heir.hear(m)) return;
    if (m.type === 'closed') { BR.toast('房主關閉房間了'); N.onChange('closed'); return; }
    if (m.type === 'full') { BR.toast('房間滿了（最多 ' + MAX + ' 個人）'); N.onChange('closed'); return; }
    var was = care.heard();
    if (m.type === 'again') { N.joined = false; toHost('join', myInfo()); }
    else if (m.type === 'beat') { if (N.joined && (m.rev > N.rev || (N.phase === 'playing' && N.me >= 0 && !N.word))) toHost('sync', {}, 0); }
    else if (m.type === 'word') { if (typeof m.w === 'string') { N.got = { r: m.r, w: E.normWord(m.w) }; fit(); N.onChange(); return; } }
    else if (m.type === 'view' && gotView(m.v)) return;
    if (was) N.onChange();
  }
  function fit() { N.word = N.got && N.phase !== 'room' && N.me >= 0 && N.got.r === N.game ? N.got.w : ''; }
  function goodGame(g, n) {
    var idx = function (x) { return x >= 0 && x < n && x % 1 === 0; }, list = function (a) { return Array.isArray(a) && a.length <= n && a.every(idx); }, nums = function (a) { return Array.isArray(a) && a.length === n && a.every(function (x) { return x >= -1 && x < 9 && x % 1 === 0; }); }, s = g && g.show;
    var gu = g && g.guess, goodGuess = gu == null || (typeof gu === 'object' && (gu.text == null || (typeof gu.text === 'string' && gu.text.length <= 16)) &&
      ['', 'right', 'wrong', 'timeout', 'judge', 'pass', 'fail'].indexOf(gu.result) >= 0 &&
      (gu.judgeDone == null || (Array.isArray(gu.judgeDone) && gu.judgeDone.length === n && gu.judgeDone.every(function (x) { return x === 0 || x === 1; }))) &&
      (gu.judge == null || (g.phase === 'over' && Array.isArray(gu.judge) && gu.judge.length === n && gu.judge.every(function (x) { return x === -1 || x === 0 || x === 1; }))));
    return !!g && g.n === n && nums(g.alive) && nums(g.done) && list(g.order) && g.order.length > 0 && list(g.cands) && ['talk', 'vote', 'show', 'guess', 'judge', 'over'].indexOf(g.phase) >= 0 && goodGuess && (g.phase !== 'talk' || (g.at >= 0 && g.at < g.order.length && g.at % 1 === 0)) &&
      (g.phase === 'talk' || g.phase === 'vote' || (!!s && nums(s.count) && nums(s.votes) && list(s.tie) && (s.out === -1 || idx(s.out)))) && (g.phase !== 'over' || (idx(g.spy) && Array.isArray(g.words) && g.words.length === 2));
  }
  function gotView(v) {
    if (!v || !Array.isArray(v.seats) || !Array.isArray(v.who) || v.who.length > MAX || (N.joined && v.rev < N.rev) || (v.phase !== 'room' && !goodGame(v.g, v.who.length)) || !v.seats.some(function (s) { return s && s.id === myId(); })) return false;
    var old = N.game + '/' + (N.v && N.v.ply);
    N.joined = true; N.rev = v.rev; N.game = v.game; N.roomName = String(v.name || '').slice(0, 16); N.phase = v.phase === 'playing' || v.phase === 'over' ? v.phase : 'room'; N.theme = W[v.theme] ? v.theme : 'all';
    N.seats = v.seats.slice(0, MAX).map(function (s) { return Object.assign(clean(s), { on: !!s.on }); }); N.who = v.who.map(function (w) { return Object.assign(clean(w), { off: !!w.off }); });
    N.me = playerOf(myId()); N.score = v.score || {}; N.wait = v.wait ? 1 : 0; N.due = v.ms > 0 ? Date.now() + Math.min(90000, v.ms) : 0; N.v = N.phase === 'room' ? null : v.g;
    if (old !== N.game + '/' + (N.v && N.v.ply)) { N.myVote = null; N.sent = ''; if (N.phase === 'over') played(v.g.words.map(E.normWord)); } fit(); BR.syncVoiceScope(); N.onChange(); return true;
  }
  /* 我講完了／我投給誰：房主直接做，客人送給房主 */
  function act(type, extra) {
    if (!N.v) return false; var m = Object.assign({ r: N.game, ply: N.v.ply }, extra); if (boss()) return hostDo(myId(), type, m);
    if (sending()) return true; if (!toHost(type, m)) { BR.toast('連線中，等一下再試'); return false; }
    if (type === 'vote') N.myVote = m.to; N.sent = type; N.sentAt = Date.now(); return true;
  }
  function sending() { return !!N.sent && Date.now() - N.sentAt < 3000; }

  /* ---------- 我們家的題目：全家共用，放在雲端 ---------- */
  function cloud(path, method, body) { return LB ? LB.lbFetchJSON(LB.LB_URL + '/leaderboard/spy/' + path + '.json', method ? { method: method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined } : {}) : Promise.reject(); }
  function words() { return E.normPairs(own); }
  function loadWords(then) { cloud('words').then(function (d) { own = d && typeof d === 'object' ? d : {}; write(OWN, own); }, function () {}).then(function () { if (then) then(); }); }
  function addWord(a, b, then) { var id = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8), x = { a: a, b: b, by: myInfo().name, ts: Date.now() }; cloud('words/' + id, 'PUT', x).then(function () { own[id] = x; write(OWN, own); return true; }, function () { return false; }).then(then); }
  function delWord(id, then) { cloud('words/' + encodeURIComponent(id), 'DELETE').then(function () { delete own[id]; write(OWN, own); return true; }, function () { return false; }).then(then); }

  document.addEventListener('visibilitychange', function () {
    if (!N.mode || document.hidden) return;
    care.back(); if (N.mode === 'guest' && N.joined) toHost('sync', {}, 0); beat();
  });
  window.addEventListener('pagehide', function (e) { if (e.persisted || !N.mode || N.phase === 'playing') return; if (!boss()) toHost('bye'); }); // 房主可能只是重新整理，等他回來

  window.SpyNet = { state: N, rooms: rooms, onRoom: onRoom, create: create, join: join, leave: leave, start: start, stop: stop, skip: skip, setTheme: setTheme, updateMe: updateMe, act: act, sending: sending, saved: saved, resume: resume, forget: forget, left: left,
    words: words, homePairs: homePairs, loadWords: loadWords, addWord: addWord, delWord: delWord, off: function (i) { return boss() ? away(i) : !!(N.who[i] && N.who[i].off); }, isHost: boss,
    onMessage: function (topic, m) {
      if (boss() && topic === BR.topicToHost()) hostMessage(m);
      else if (N.mode === 'guest' && (topic === BR.topicGuest(myId()) || topic === BR.topicGuest('all'))) guestMessage(m);
    },
    onConnect: function () { care.online(); if (boss()) { changed(); deal(); beat(); } else if (N.mode === 'guest') { if (N.joined) toHost('sync', {}, 0); beat(); } } };
})();
