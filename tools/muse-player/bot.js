#!/usr/bin/env node
'use strict';
/* Muse 玩家小程式：以玩家身分加入《超級猜一猜》（預設）、《傳情畫意》（--game draw）或《暗棋》（--game banqi）房間，Muse 用指令檔操作。
   協定跟 sketch-net.js／draw-net.js／banqi-net.js 的客人端一樣：往 catmj/<token>/tohost 送 {game:遊戲代號,...}，
   收 catmj/<token>/guest/<我的id> 與 guest/all。相容線上 -139。
   用法見 README.md。 */
const fs = require('fs'), path = require('path');
const { D, strokesToInk, renderInkPNG } = require('./ink');
const { MqttTransport, FakeBusTransport } = require('./transport');

const BROKER = 'wss://broker.emqx.io:8084/mqtt';
const HALL = 'catmj-family-hall-v1';
const EMOS = ['😂', '👏', '❤️', '😱', '🤪', '👍'];
const GAMES = { sketch: '超級猜一猜', draw: '傳情畫意', banqi: '暗棋', eleven: '十一點半', boom: '爆炸貓', big2: '大老二', idiot2: '白癡大老二', mahjong: '台灣麻將', dice: '吹牛骰子', camel: '駱駝大賽', richman: '地產大亨' };
/* 防呆：遊戲代號打錯直接報錯退出，不靜默當超級猜一猜（會去找錯遊戲的房） */
const GAME_ARG = arg('game', 'sketch');
if (!GAMES[GAME_ARG]) {
  console.error('✗ 不認得的遊戲代號「' + GAME_ARG + '」。正確代號：' +
    Object.keys(GAMES).map(k => k + '（' + GAMES[k] + '）').join('、') +
    '。請確認邀請提示詞裡的遊戲名稱，改好 --game 再啟動。');
  process.exit(2);
}
const GAME = GAME_ARG;
/* 快速／認真模式：預設快速（舊提示詞相容）；無效值報錯，不自己猜 */
const PACE = arg('pace', 'fast');
if (!['fast', 'serious'].includes(PACE)) {
  console.error('✗ 不認得的陪玩速度「' + PACE + '」。正確值：fast（⚡快速）或 serious（🧠認真）。請照邀請提示詞的 --pace 再啟動。');
  process.exit(2);
}
const PACE_LABEL = PACE === 'serious' ? '🧠 認真' : '⚡ 快速';
const GAME_NAME = GAMES[GAME];
const IS_DRAW = GAME === 'draw';
const IS_BANQI = GAME === 'banqi';
const IS_BIG2 = GAME === 'big2' || GAME === 'idiot2';
const IS_IDIOT = GAME === 'idiot2';
const IS_DICE = GAME === 'dice';
const IS_CAMEL = GAME === 'camel';
const IS_RICHMAN = GAME === 'richman';
const GAME_CODE = IS_DICE ? 'bluff' : GAME; // 吹牛骰子連線代號是 bluff
const IS_NEW = ['eleven', 'boom', 'big2', 'idiot2', 'mahjong', 'dice', 'camel', 'richman'].includes(GAME);
const GAME_DIR = process.env.MUSE_PLAYER_GAME_DIR || process.env.RIN_GAME_DIR || path.join(__dirname, '..', '..');
const BQ = IS_BANQI ? require(path.join(GAME_DIR, 'banqi-engine.js')) : null;

function arg(name, def) { const i = process.argv.indexOf('--' + name); return i >= 0 ? process.argv[i + 1] : def; }
function hasFlag(name) { return process.argv.includes('--' + name); }
const NAME = (arg('name', 'Muse') || 'Muse').slice(0, 10);
const AVATAR = arg('avatar', 'beauty');
const WORK = path.resolve(arg('work', path.join(__dirname, 'work')));
const PING_MS = Number(arg('ping-ms', 2000));
fs.mkdirSync(path.join(WORK, 'cmd'), { recursive: true });
fs.mkdirSync(path.join(WORK, 'img'), { recursive: true });

/* 我的身分：固定存 work/id.json，重啟 bot 還是同一個玩家（房主認得回來） */
let myId;
try { myId = JSON.parse(fs.readFileSync(path.join(WORK, 'id.json'), 'utf8')).id; } catch (e) {}
if (!myId) {
  myId = 'c' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  fs.writeFileSync(path.join(WORK, 'id.json'), JSON.stringify({ id: myId }));
}

/* 要進哪一間：--token / --invite 連結 / --room-name 從大廳找 / --latest 最新一間同遊戲房間 */
let token = arg('token', '');
const invite = arg('invite', '');
if (!token && invite) { const m = invite.match(/[?&]k=([0-9a-f]{20,80})/) || invite.match(/^([0-9a-f]{20,80})$/); if (m) token = m[1]; }
const wantRoomName = arg('room-name', '');
const wantLatest = hasFlag('latest');
const wantHostName = String(arg('host-name', '') || '').slice(0, 16); // 邀請提示詞帶的房主名字，用來驗同名房是不是家人開的
const COLLECT_MS = Math.max(0, Number(arg('collect-ms', 3000)) || 0); // 先收集大廳廣告再挑最新房，不要先到先贏
const SEARCH_TIMEOUT_MS = Math.max(5000, Number(arg('search-timeout-ms', 90000)) || 90000);
const JOIN_TIMEOUT_MS = Math.max(5000, Number(arg('join-timeout-ms', 30000)) || 30000);
/* 防呆：缺必要參數直接報錯，不自己亂挑房 */
if ((!wantRoomName || wantRoomName.startsWith('--')) && !wantLatest && !token) {
  console.error('✗ 缺少要進的房間。請照邀請提示詞啟動：node bot.js --game ' + GAME +
    ' --room-name "房間名稱" --host-name "房主名字" --name "你的名字"（或 --latest 進最新一間' + GAMES[GAME] + '房）。' +
    '提示詞不完整就先問家人重新複製，不要自己猜房間。');
  process.exit(2);
}
if (!wantHostName && wantRoomName)
  console.error('⚠ 沒有 --host-name，無法驗證房主（舊提示詞）：同名房間可能進錯。建議請家人重新複製新版邀請提示詞。');

/* 防呆：同一個 work 資料夾只准一個 bot 程序，兩個會搶指令檔 */
const LOCK_FILE = path.join(WORK, 'bot.lock');
(function acquireLock() {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = fs.openSync(LOCK_FILE, 'wx');
      fs.writeFileSync(fd, String(process.pid)); fs.closeSync(fd);
      const release = () => { try { if (fs.readFileSync(LOCK_FILE, 'utf8') === String(process.pid)) fs.unlinkSync(LOCK_FILE); } catch (e) {} };
      process.on('exit', release);
      process.on('SIGTERM', () => process.exit(0));
      process.on('SIGINT', () => process.exit(0));
      return;
    } catch (e) {
      let pid = 0;
      try { pid = Number(fs.readFileSync(LOCK_FILE, 'utf8')) || 0; } catch (e2) {}
      let alive = false;
      if (pid && pid !== process.pid) { try { process.kill(pid, 0); alive = true; } catch (e3) { alive = e3.code === 'EPERM'; } }
      if (alive) {
        console.error('✗ 已經有一個 bot 在用這個資料夾（' + WORK + '，pid ' + pid + '），不要重複啟動。' +
          '如果那個 bot 已經沒在玩，先 node cmd.js quit 結束它，再重新啟動。');
        process.exit(2);
      }
      try { fs.unlinkSync(LOCK_FILE); } catch (e4) {} // 舊鎖（程序已結束）清掉重試
    }
  }
})();

const S = {
  connected: false, joined: false, closed: '', token: token || null, roomName: wantRoomName || '',
  hostId: '', epoch: 0, rev: 0, round: 0, phase: 'searching', seats: [], who: [], me: -1,
  v: null, total: {}, pages: {}, lack: {}, deadline: 0, mine: null, bak: null,
  chatLog: [], emoLog: [], lastResult: null, startedAt: Date.now(), searchingSince: Date.now(),
  hostVerified: null, warning: '', searchNote: '', joiningSince: 0, exitScheduled: false,
  secret: null, readyList: [], readyFlag: false, readyRound: -1, leftRoom: false, mjAutoplay: false, roomCode: '', identity: -1, lobbySeats: [], lastSeq: null, pendingMj: null, actionSeq: 0, lastResyncAt: 0
};
const roomsSeen = {}; // 大廳廣告
let pubQueue = [], pubTimer = 0, lastPubAt = 0, pubTimes = [];

const transport = arg('fake-bus', '')
  ? new FakeBusTransport(arg('fake-bus'))
  : new MqttTransport(arg('broker', BROKER), myId);

function topicToHost() { return 'catmj/' + S.token + '/tohost'; }
function topicGuest(id) { return 'catmj/' + S.token + '/guest/' + id; }
/* 發訊息節流：公開 broker 每條連線每秒最多收 10 則，bot 自己壓在約 8 則/秒內 */
function publish(topic, obj, qos) {
  pubQueue.push([topic, obj, qos]);
  if (!pubTimer) pumpPub();
  return true;
}
function pumpPub() {
  pubTimer = setTimeout(() => {
    pubTimer = 0;
    const now = Date.now();
    pubTimes = pubTimes.filter(t => now - t < 1000);
    while (pubQueue.length && pubTimes.length < 8) {
      const [topic, obj, qos] = pubQueue.shift();
      if (transport.publish(topic, obj, qos)) { pubTimes.push(Date.now()); lastPubAt = Date.now(); }
    }
    if (pubQueue.length) pumpPub();
  }, Math.max(0, 130 - (Date.now() - lastPubAt)));
}
function stamp(m) { m.he = S.epoch; m.hid = S.hostId; return m; }
function toHost(type, extra, qos) {
  if (!S.token) return false;
  if (IS_BIG2 && S.leftRoom && type !== 'leave') return false; // 已離開就不再 ping/sync，免得房主端把座位標回 connected
  extra = extra || {};
  if (IS_BIG2) return publish(topicToHost(), Object.assign({ game: 'big2', type: 'b2-' + type, clientId: myId }, extra), qos);
  if (GAME === 'mahjong') return publish(topicToHost(), Object.assign({ type, clientId: myId }, extra), qos);
  return publish(topicToHost(), stamp(Object.assign({ game: GAME_CODE, type, id: myId }, extra)), qos);
}
function syncType() { return GAME === 'mahjong' ? 'resync' : 'sync'; }
function myInfo() { return { id: myId, name: NAME, avatar: AVATAR, color: arg('color', 'purple') }; } // 地產2人代表色（撞色房主引擎自動錯開）
function playerOf(id) { return S.who.findIndex(w => w.id === id); }
function stage() { return S.v ? S.v.phase + '/' + S.v.at : ''; }

function subscribeRoom() {
  transport.subscribe(topicGuest(myId), 1);
  transport.subscribe(topicGuest('all'), 1);
}
function knock() {
  if (IS_BIG2 && S.leftRoom) return;
  if (IS_BIG2) toHost('join', { name: NAME, avatar: AVATAR, canSpec: false, canHost: false });
  else if (GAME === 'mahjong') toHost('join', { name: NAME, avatar: AVATAR, spectator: false, annSync: false, hv: 0, discardPauseMs: 0 });
  else if (IS_RICHMAN) toHost('join', Object.assign(myInfo(), { bot: true })); // 房主端標 bot，家人看得出是 Muse
  else toHost('join', myInfo());
}

/* ---------- 收訊息（照 sketch-net.js 客人端 + roomHeir 的規則） ---------- */
function follow(epoch, host) { S.epoch = epoch; S.hostId = host; S.rev = 0; }
function hearHeir(m) {
  const he = Math.floor(m.he) || 0, hid = String(m.hid || '');
  if (m.type === 'here') return true; // 別人報到；bot 故意不報到，才不會被選去當房主
  if (m.type === 'handoff') {
    if (he <= S.epoch || !m.b || !Array.isArray(m.b.seats)) return true;
    S.bak = m.b;
    if (m.to === myId) {
      // 房主交棒給我：我不當房主，馬上再交給下一位真人
      const next = (m.b.seats || []).filter(s => s.on && s.id !== myId && s.id !== hid)[0];
      if (next) {
        S.epoch = he + 1; S.hostId = next.id; S.rev = 0; S.joined = false;
        publish(topicGuest('all'), { game: GAME_CODE, type: 'handoff', he: S.epoch, hid, to: next.id, b: m.b }, 1); // hid 保持原房主，接手的人才知道誰離開了（暗棋算離開的人輸）
        log('房主交棒給我，已轉交給 ' + next.name);
        setTimeout(knock, 800);
      } else {
        closeRoom('房主離開且沒有其他真人可接手，bot 不當房主，這局停在這裡', '告訴家人房主離開了，等下一次邀請再進來');
      }
      writeState(); return true;
    }
    follow(he, String(m.to || '')); S.joined = false; setTimeout(knock, 600);
    return true;
  }
  if (he < S.epoch) return true;
  if (hid && (he > S.epoch || hid !== S.hostId)) {
    if (he === S.epoch && he && hid > S.hostId) return true;
    follow(he, hid); toHost('sync');
  }
  if (m.b && Array.isArray(m.b.seats) && Array.isArray(m.b.who)) S.bak = m.b;
  return false;
}
function clock(ms) { S.deadline = typeof ms === 'number' && isFinite(ms) && ms > 0 ? Date.now() + Math.min(ms, 600000) : 0; }
function gotView(v) {
  if (!v || !Array.isArray(v.seats) || !Array.isArray(v.who)) return;
  if (S.joined && v.rev < S.rev) return;
  if (!v.seats.some(s => s && s.id === myId)) return; // 名單還沒有我，先不算進房
  if (v.round !== S.round) { S.pages = {}; S.lack = {}; S.mine = null; }
  S.joined = true; S.rev = v.rev; S.round = v.round; S.roomName = String(v.name || S.roomName).slice(0, 16);
  if (v.host) S.hostId = v.host;
  S.phase = v.phase; S.total = v.total || {}; S.wins = v.wins || {}; S.seats = v.seats; S.who = v.who;
  S.me = playerOf(myId); S.v = v.phase === 'room' ? null : v.g; clock(v.left);
  S.legAck = v.legAck || null;
  if (IS_CAMEL && S.v && S.v.phase === 'legEnd' && S.me >= 0 && !(S.legAck && S.legAck.acks && S.legAck.acks[S.me])
      && S.legAckSent !== (S.v.leg + ':' + S.v.ply)) {
    S.legAckSent = S.v.leg + ':' + S.v.ply; // 段結算自動確認，不卡全桌（結果已寫進 state 可看）
    toHost('leg-ack', { r: S.round, ply: S.v.ply });
  }
  S.dice = v.dice || null; S.rollEnd = v.roll > 0 ? Date.now() + v.roll : 0;
  if (S.mine && (S.phase === 'room' || (IS_BANQI ? (!S.v || S.v.ply !== S.mine.m.ply) : IS_DRAW ? (S.mine.type === 'award' ? (S.phase !== S.mine.m.k) : (S.phase !== 'play' || S.mine.m.step !== (S.v && S.v.step))) : S.mine.m.k !== stage()) || (S.v && S.v.done && S.v.done[S.me]))) S.mine = null;
  renderTaskImages();
  writeState();
}
function gotPage(m) {
  const p = m.p;
  if (!p || !(p.v > 0) || m.r !== S.round || !(m.b >= 0 && m.b < 8) || !(m.s >= 0 && m.s < 8)) return;
  if (p.d ? !D.goodInk(p.d) : !(IS_DRAW && typeof p.t === 'string')) return;
  if (!IS_DRAW && m.s !== 0) return;
  S.pages[m.b + '-' + m.s] = p; delete S.lack[m.b + '-' + m.s];
  renderTaskImages(); writeState();
}
function missing() {
  const g = S.v, out = [], now = Date.now(); if (!g || IS_BANQI || IS_NEW || !g.ver) return out;
  g.ver.forEach((row, b) => { (IS_DRAW ? row : [row[0]]).forEach((v, st) => {
    const k = b + '-' + st, p = S.pages[k];
    if (!(v > 0) || (p && p.v === v)) { delete S.lack[k]; return; }
    if (!S.lack[k]) S.lack[k] = now;
    if (now - S.lack[k] >= 2500) out.push([b, st, IS_DRAW
      ? (S.phase === 'play' && S.me >= 0 && D.bookOf(g.n, g.step, S.me) === b && st < g.step ? 0 : S.phase === 'show' ? Math.abs(b - g.pos[0]) : 1)
      : (b - g.at + g.n) % g.n]);
  }); });
  return out.sort((a, b) => a[2] - b[2]).slice(0, 8).map(x => [x[0], x[1]]);
}
function onMessage(topic, msg) {
  if (!msg || typeof msg !== 'object') return;
  if (topic === HALL + '/rooms') {
    const isAd = IS_BIG2 ? (msg.type === 'room' && msg.game === 'big2' && (IS_IDIOT ? msg.variant === 'idiot' : msg.variant !== 'idiot'))
      : GAME === 'mahjong' ? (msg.type === 'room' && msg.game === 'mahjong')
      : msg.type === GAME_CODE + '-room';
    if (isAd && /^[0-9a-f]{20,80}$/.test(msg.roomId || '')) {
      const prev = roomsSeen[msg.roomId];
      roomsSeen[msg.roomId] = { roomId: msg.roomId, hostId: msg.hostClientId || '', hostName: String(msg.hostName || ''),
        name: String(msg.name || ''), humans: msg.humans, playing: msg.status === 'playing', roomCode: msg.roomCode || '',
        createdAt: Number(msg.createdAt) || (prev && prev.createdAt) || 0,
        firstSeen: prev ? prev.firstSeen : Date.now(), ts: Date.now() };
    }
    if (msg.type === GAME_CODE + '-closed' || msg.type === 'room-closed') delete roomsSeen[msg.roomId];
    maybePickRoom(); return;
  }
  if (topic === HALL + '/chat' && msg.type === 'hall-chat' && msg.clientId !== myId) {
    S.chatLog.push({ from: String(msg.name || '家人').slice(0, 10), text: String(msg.text || '').slice(0, 80), ts: Date.now() });
    S.chatLog = S.chatLog.slice(-20); writeState(); return;
  }
  if (topic === HALL + '/presence' && msg.type === 'name-check' && msg.name === NAME) { publishPresence(); return; }
  if (!S.token || (topic !== topicGuest(myId) && topic !== topicGuest('all'))) return;
  if (IS_NEW) { newOnMessage(msg); return; }
  if (msg.game !== GAME) {
    if (msg.type === 'chat' && msg.msg) { // 同房聊天（麻將式 relay）
      S.chatLog.push({ from: String(msg.msg.name || '家人').slice(0, 10), text: String(msg.msg.text || '').slice(0, 80), ts: Date.now() });
      S.chatLog = S.chatLog.slice(-20); writeState();
    }
    return;
  }
  if (hearHeir(msg)) { writeState(); return; }
  if (msg.type === 'closed') closeRoom('房主關閉房間了', '告訴家人房間已關閉，等下一次邀請再進來');
  else if (msg.type === 'full') closeRoom('房間滿了', '告訴家人房間滿了，等有人離開或下一局再重新邀請');
  else if (msg.type === 'again') { S.joined = false; knock(); }
  else if (msg.type === 'hb') { if (S.joined) { if (msg.rev > S.rev) toHost('sync'); else clock(msg.left); } }
  else if (msg.type === 'page') { gotPage(msg); return; }
  else if (msg.type === 'lack') {
    if (msg.r === S.round && Array.isArray(msg.l))
      msg.l.slice(0, 8).forEach((x, i) => {
        const p = Array.isArray(x) && S.pages[x[0] + '-' + x[1]];
        if (p && p.v === x[2]) setTimeout(() => toHost('page', { r: S.round, b: x[0], s: x[1], p }), i * 260);
      });
  }
  else if (msg.type === 'emo' && Array.isArray(msg.l)) {
    msg.l.filter(x => Array.isArray(x) && x[1] !== myId && EMOS[x[0]]).slice(0, 12)
      .forEach(x => S.emoLog.push({ emo: EMOS[x[0]], ts: Date.now() }));
    S.emoLog = S.emoLog.slice(-20);
  }
  else if (msg.type === 'view') { gotView(msg.v); return; }
  writeState();
}
/* 挑房防呆：先收集廣告 COLLECT_MS 再挑，避免同名房先到先贏進錯房。
   排序：房主驗證通過 > 廣告沒房主名（舊版房主，未驗證）> 房主不符（不進）；
   同級挑 createdAt 最新（廣告沒帶就用第一次看到的時間）。 */
let collectTimer = 0;
function hostMatch(r) { // 2=驗證通過 1=廣告沒房主名無法驗 0=房主不符
  if (!wantHostName) return 1;
  if (!r.hostName) return 1;
  return r.hostName === wantHostName ? 2 : 0;
}
function roomCandidates() {
  const list = Object.values(roomsSeen).filter(r => Date.now() - r.ts < 12000);
  return wantRoomName ? list.filter(r => r.name === wantRoomName) : list;
}
function maybePickRoom() {
  if (S.token || S.closed || collectTimer) return;
  const cands = roomCandidates().filter(r => hostMatch(r) > 0);
  if (!cands.length) {
    const wrong = roomCandidates().filter(r => hostMatch(r) === 0);
    if (wrong.length && !S.searchNote) {
      S.searchNote = '有同名房間「' + wantRoomName + '」，但房主是「' + wrong[0].hostName + '」，不是邀請寫的「' + wantHostName + '」，不進錯房，繼續等正確的房間';
      log(S.searchNote); writeState();
    }
    return;
  }
  collectTimer = setTimeout(() => { collectTimer = 0; pickRoom(); }, COLLECT_MS);
  writeState();
}
function pickRoom() {
  if (S.token || S.closed) return;
  const cands = roomCandidates().filter(r => hostMatch(r) > 0)
    .sort((a, b) => (hostMatch(b) - hostMatch(a)) ||
      (wantLatest ? (a.playing - b.playing) : 0) ||
      ((b.createdAt || b.firstSeen) - (a.createdAt || a.firstSeen)));
  const pick = cands[0];
  if (!pick) { maybePickRoom(); return; }
  S.token = pick.roomId; S.roomName = pick.name; S.hostId = pick.hostId; S.phase = 'room'; S.roomCode = pick.roomCode || '';
  S.joiningSince = Date.now();
  S.hostVerified = wantHostName ? hostMatch(pick) === 2 : null;
  if (wantHostName && !pick.hostName)
    S.warning = '這間房的廣告沒有房主名字（房主可能是舊版），無法驗證房主；進房後請確認房主是「' + wantHostName + '」，不對就離開告訴家人';
  else if (!wantHostName)
    S.warning = '沒有 --host-name，未驗證房主；進房後請確認是家人開的房，不對就離開告訴家人';
  log('找到房間「' + pick.name + '」（房主「' + (pick.hostName || '未知') + '」' +
    (S.hostVerified ? '，房主驗證通過' : '，未驗證房主') + '），加入中');
  subscribeRoom(); knock(); setTimeout(knock, 600); setTimeout(knock, 1300);
  writeState();
}
/* 終局狀態：寫明原因＋下一步，寫完 state 後乾淨退出，不靠 Muse 記得 leave+quit */
function closeRoom(reason, next) {
  if (S.exitScheduled) return;
  S.closed = reason + (next ? '。下一步：' + next : '');
  S.joined = false; S.exitScheduled = true;
  log(S.closed);
  writeState();
  setTimeout(() => { flushState(); process.exit(0); }, 400);
}
function publishPresence() {
  publish(HALL + '/presence', { type: 'presence', clientId: myId, name: NAME, avatar: AVATAR,
    status: S.token ? 'room' : 'hall', roomName: S.roomName || '', voiceOn: false, speaking: false, ts: Date.now() }, 0);
}

/* ---------- 圖片：要猜的圖、投票選項都渲染成 PNG 給 Muse 看 ---------- */
const rendered = {};
function renderPage(b, st, tag) {
  if (tag == null) { tag = st; st = 0; }
  const p = S.pages[b + '-' + st];
  if (!p || !p.d) return null;
  const key = S.round + '-' + b + '-' + st + '-' + p.v;
  const file = path.join(WORK, 'img', tag + '-' + key + '.png');
  if (rendered[key] !== file) { renderInkPNG(p.d, file, 720); rendered[key] = file; }
  return file;
}
function renderTaskImages() {
  if (!S.v || IS_BANQI || IS_NEW) return;
  if (IS_DRAW) {
    if (S.phase === 'play' && S.me >= 0 && D.kind(S.v.step) === 'guess') { const pr = drawPrompt(); if (pr && pr.d) renderPage(D.bookOf(S.v.n, S.v.step, S.me), pr.from, 'guess'); }
    if (S.phase === 'show' || S.phase === 'over') { const [b, pg] = S.v.pos; if (pg > 0) renderPage(b, pg - 1, 'show'); }
    if (S.phase === 'vote' || S.phase === 'vote2') (S.v.pics || []).forEach(x => { if (x.by !== S.me) renderPage(x.b, x.s, 'award'); });
    return;
  }
  if (['guess', 'judge', 'reveal'].includes(S.phase)) renderPage(S.v.at, 0, 'guess');
  if (S.phase === 'vote' || S.phase === 'vote2') for (let b = 0; b < S.v.n; b++) if (b !== S.me) renderPage(b, 0, 'vote');
}
/* 傳情畫意：這一棒要看的東西（照 draw.js 的 find）。只回傳畫面本來就看得到的，不洩漏其他人的題目 */
function pageOf(b, st) {
  const v = S.v && S.v.ver[b] && S.v.ver[b][st], p = S.pages[b + '-' + st];
  return v < 0 ? { skip: 1 } : v > 0 && p && p.v === v ? p : null;
}
function drawPrompt(book, step) {
  const g = S.v; book = book == null ? D.bookOf(g.n, g.step, S.me) : book; step = step == null ? g.step : step;
  let wait = false;
  const word = g.choices[book][Math.max(0, g.picks[book])];
  const r = D.prompt(book, step, word, (x, st) => { const p = pageOf(x, st); if (!p) wait = true; return wait ? null : p; });
  return wait ? { wait: true } : r || { none: true };
}

/* ---------- 狀態檔：Muse 看這份就知道現在要做什麼。別人的題目不寫進來（畫面本來就看不到） ---------- */
function drawAwardOptions(v, me) { // 投圖（跟超級猜一猜一樣）：本局所有畫列出來，自己畫的不列，決定由 Muse 自己做
  return (v.pics || []).filter(x => x.by !== me).map(x => ({
    index: x.id, id: x.id, title: x.t, author: S.who[x.by] ? S.who[x.by].name : '?',
    name: '「' + x.t + '」' + (S.who[x.by] ? S.who[x.by].name : '?') + ' 畫的',
    imagePng: renderPage(x.b, x.s, 'award')
  }));
}
function awardNames(v) {
  if (v.funPics || v.artPics) { // 傳情畫意投圖：得獎圖題目＋作者
    const one = list => (list || []).map(x => '「' + x.t + '」' + (S.who[x.by] ? S.who[x.by].name : '?') + ' 畫的（' + x.v + ' 票）');
    return { funny: one(v.funPics), art: one(v.artPics) };
  }
  const one = votes => { const top = Math.max.apply(null, (votes || [0]).concat(0)); return top > 0 ? S.who.filter((w, i) => votes[i] === top).map(w => w.name) : []; };
  return { funny: one(v.fun), art: one(v.art) };
}
function drawTaskInfo(v, me) {
  const done = v.done[me], baton = '第 ' + (v.step + 1) + '／' + v.steps + ' 棒';
  if (S.phase === 'pick') {
    if (S.dice && S.rollEnd > Date.now()) return { kind: 'wait', hint: '擲骰子抓位中…' };
    return done ? { kind: 'wait', hint: '已選題目，等大家選完' }
      : { kind: 'pick', choices: v.choices[me], hint: '選題目：cmd pick <0-2>，或 cmd own <自訂題目>（不要說出來）' };
  }
  if (S.phase === 'play') {
    const kind = D.kind(v.step), book = D.bookOf(v.n, v.step, me);
    if (done) return { kind: 'wait', step: v.step, hint: baton + '已交出，等大家' + (kind === 'draw' ? '畫完（想改用 cmd reopen）' : '猜完') };
    const pr = drawPrompt(book, v.step);
    if (pr.wait) return { kind: 'wait', step: v.step, hint: baton + (kind === 'draw' ? '收題目中…' : '收圖中…') };
    if (kind === 'draw') return { kind: 'draw', step: v.step, promptText: pr.t, hint: baton + '，畫「' + pr.t + '」：先 cmd preview <strokes檔> 看預覽，再 cmd draw <strokes檔>（圖裡不要寫字）' };
    const src = pr.d && pr.from >= 0 ? drawPrompt(book, pr.from) : null;
    const wordLen = src && !src.wait && src.t ? D.textLen(src.t) : null;
    return { kind: 'guess', step: v.step, wordLen, imagePng: pr.d ? renderPage(book, pr.from, 'guess') : null,
      hint: baton + (pr.none ? '，沒有圖，自己編一個：cmd guess <詞>' : '，題目 ' + wordLen + ' 個字，看 imagePng 寫下你猜的：cmd guess <詞>') };
  }
  if (S.phase === 'vote' || S.phase === 'vote2') {
    const art = S.phase === 'vote2';
    return done ? { kind: 'wait', hint: '已投票，等大家投完' }
      : { kind: 'vote', award: art ? 'art' : 'funny', options: drawAwardOptions(v, me),
          hint: '投' + (art ? '畫得最好看' : '最好笑') + '的圖：看 options 每張圖（題目＋誰畫的），cmd vote <圖編號>，例如 cmd vote 0-2（不能投自己畫的）' };
  }
  if (S.phase === 'show' || S.phase === 'over') {
    const [b, pg] = v.pos, step = pg - 1, owner = S.who[b] ? S.who[b].name : '?';
    const base = { book: b, page: pg, owner, pos: v.pos };
    if (S.phase === 'over') return Object.assign(base, { kind: 'over', hint: '這局結束，等房主再開一局（不再開就 leave、quit）', awards: awardNames(v),
      standings: S.who.map((w, i) => ({ name: w.name, score: v.score[i], total: S.total[w.id] || 0 })).sort((a, b2) => b2.score - a.score) });
    if (pg === 0) return Object.assign(base, { kind: 'show', hint: '翻本：' + owner + ' 的本子，題目公布中，等房主翻頁' });
    const page = pageOf(b, step);
    if (!page) return Object.assign(base, { kind: 'wait', hint: '翻本收圖中…' });
    if (D.kind(step) === 'draw') return Object.assign(base, { kind: 'show', imagePng: page.d ? renderPage(b, step, 'show') : null,
      hint: '翻本：' + (page.skip ? S.who[D.playerOf(v.n, step, b)].name + ' 這張沒畫到' : S.who[D.playerOf(v.n, step, b)].name + ' 畫的圖') + '，等房主翻頁' });
    const pr = drawPrompt(b, step), j = v.now;
    const info = Object.assign(base, { guessText: page.skip ? '' : page.t, guesser: S.who[D.playerOf(v.n, step, b)].name,
      imagePng: pr.d ? renderPage(b, pr.from, 'show') : null });
    if (j && Array.isArray(j.by) && j.by.indexOf(me) < 0 && !(j.votes && j.votes[me]))
      return Object.assign(info, { kind: 'vote', hint: '翻本評分：看 imagePng，' + info.guesser + ' 猜「' + (info.guessText || '（沒猜）') + '」，猜對嗎？cmd vote yes 或 cmd vote no' });
    return Object.assign(info, { kind: 'show', hint: '翻本：' + info.guesser + ' 猜「' + (info.guessText || '（沒猜）') + '」' + (j ? (j.ok ? '，猜對兩人各 +1 分' : '，等大家評分') : '') + '，等房主翻頁' });
  }
  return { kind: S.phase, hint: '' };
}

/* ---------- 暗棋：文字棋盤。只用 view 的 cells（沒翻的一律 15），絕不碰備份裡的暗棋 ---------- */
function coord(i) { return 'abcd'[i & 3] + ((i >> 2) + 1); }
function cellText(p) { return !p ? '　空' : p === BQ.HID ? '　蓋' : (p < 8 ? '紅' : '黑') + BQ.NAMES[p]; }
function boardText(cells) {
  const rows = ['　　a　　b　　c　　d'];
  for (let r = 0; r < 8; r++) rows.push((r + 1) + ' ' + [0, 1, 2, 3].map(c => cellText(cells[r * 4 + c])).join(' '));
  return rows.join('\n');
}
function lastText(v) {
  const L = v.last; if (!L) return '';
  const who = S.who[L.by] ? S.who[L.by].name : '?';
  if (L.f != null) return who + ' 翻開 ' + coord(L.f) + ' 是' + cellText(L.p).trim();
  return who + ' ' + cellText(L.p).trim() + ' ' + coord(L.a) + '→' + coord(L.b) + (L.cap ? '，吃掉' + cellText(L.cap).trim() : '');
}
function legalMoves(v, me) {
  const out = [];
  if (v.run >= 0) { // 連吃中：同一顆繼續吃，或停手
    BQ.capsFrom(v.cells, v.run).forEach(t => out.push({ cmd: 'move ' + coord(v.run) + ' ' + coord(t), text: coord(v.run) + '→' + coord(t) + ' 吃' + cellText(v.cells[t]).trim() }));
    out.push({ cmd: 'move stop', text: '停手' });
    return out;
  }
  v.cells.forEach((p, i) => { if (p === BQ.HID) out.push({ cmd: 'move flip ' + coord(i), text: '翻 ' + coord(i) }); });
  if (v.colors) BQ.allMoves(v.cells, v.colors[me]).forEach(([a, b]) =>
    out.push({ cmd: 'move ' + coord(a) + ' ' + coord(b), text: coord(a) + '→' + coord(b) + (v.cells[b] ? ' 吃' + cellText(v.cells[b]).trim() : ' ' + cellText(v.cells[a]).trim() + '走一格') }));
  return out;
}
function banqiTaskInfo(v, me) {
  const board = boardText(v.cells), last = lastText(v);
  const captured = i => v.colors ? v.dead.filter(p => BQ.colorOf(p) !== v.colors[i]).map(p => cellText(p).trim()) : [];
  const base = { boardText: board, cells: v.cells, ply: v.ply, turn: v.turn, lastMove: last,
    myColor: v.colors ? (v.colors[me] === 0 ? '紅' : '黑') : null,
    oppColor: v.colors ? (v.colors[1 - me] === 0 ? '紅' : '黑') : null,
    capturedByMe: captured(me), capturedByOpp: captured(1 - me),
    hiddenLeft: v.cells.filter(p => p === BQ.HID).length, quietLeft: BQ.QUIET_MAX - v.quiet };
  if (S.phase === 'over' || v.over) {
    const o = v.over || {}, w = S.who[o.winner];
    const why = { all: '對方的棋被吃光', stuck: '對方沒有棋可以動', resign: '認輸', left: '離開了', abort: '有人斷線，這局不算', quiet: '連續 50 步沒翻沒吃' }[o.why] || o.why || '';
    return Object.assign(base, { kind: 'over', winner: w ? w.name : null, why,
      hint: '這局結束：' + (w ? w.name + ' 贏了（' + why + '）' : '和局（' + why + '）') + '。等房主再開一局，不再開就 leave、quit',
      standings: S.who.map(x => ({ name: x.name, score: (S.wins || {})[x.id] || 0 })).sort((a, b) => b.score - a.score) });
  }
  if (v.turn !== me) return Object.assign(base, { kind: 'wait',
    hint: '等 ' + (S.who[v.turn] ? S.who[v.turn].name : '對方') + ' 下棋' + (last ? '（上一步：' + last + '）' : '') });
  const legal = legalMoves(v, me);
  return Object.assign(base, { kind: 'move', legalMoves: legal,
    hint: (v.colors ? '換你了，你是' + base.myColor + '棋' : '換你了，翻一顆決定顏色') +
      (v.run >= 0 ? '，可以連吃（或 cmd move stop 停手）' : '') +
      (last ? '。上一步：' + last : '') +
      '。下法：cmd move flip <格子> 翻棋、cmd move <從> <到> 走棋/吃棋，格子 a1～d8，合法步看 legalMoves' });
}

/* ---------- 本批五款：十一點半／爆炸貓／大老二／白癡大老二／麻將 ----------
   state 只寫自己看得到的：自己的牌、公開場面；房主備份（snap/backup，含別人的牌）收到就丟掉，絕不寫進 state。 */
const EV = GAME === 'eleven' ? require(path.join(GAME_DIR, 'eleven-engine.js')) : null;
const BM = GAME === 'boom' ? require(path.join(GAME_DIR, 'boom-engine.js')) : null;
const B2E = IS_BIG2 ? require(path.join(GAME_DIR, 'big2-engine.js')) : null;
const MJ = GAME === 'mahjong' ? require(path.join(GAME_DIR, 'engine.js')) : null;
const BL = IS_DICE ? require(path.join(GAME_DIR, 'bluff-engine.js')) : null;
const CM = IS_CAMEL ? require(path.join(GAME_DIR, 'camel-engine.js')) : null;
const RM = IS_RICHMAN ? require(path.join(GAME_DIR, 'richman-engine.js')) : null;
function nm(i) { return S.who[i] ? S.who[i].name : '玩家' + i; }
function secLeft() { return S.deadline ? Math.max(0, Math.round((S.deadline - Date.now()) / 1000)) : null; }

/* 十一點半／爆炸貓 pack（跟 sketch 同形狀：seats/who/g/ms） */
function gotPack(v) {
  if (!v || !Array.isArray(v.seats) || !Array.isArray(v.who)) return;
  if (S.joined && v.rev < S.rev) return;
  if (!v.seats.some(s => s && s.id === myId)) return;
  if (v.round !== S.round) { S.mine = null; if (!(S.secret && S.secret.r === v.round)) S.secret = null; }
  S.joined = true; S.rev = v.rev; S.round = v.round; S.roomName = String(v.name || S.roomName).slice(0, 16);
  if (v.host) S.hostId = v.host;
  S.phase = v.phase; S.seats = v.seats; S.who = v.who; S.me = playerOf(myId);
  S.v = v.phase === 'room' ? null : v.g; S.readyList = v.ready || []; S.wins = v.wins || {};
  if (IS_DICE && S.secret && Array.isArray(S.secret.d)) S.secret.d = S.secret.d.map((d, i) => i === S.me ? d : null);
  clock(v.ms);
  if (S.mine && S.v && S.mine.m.ply !== S.v.ply) S.mine = null;
  if (IS_DICE && S.v && S.v.phase === 'bid' && S.me >= 0 && !(S.secret && S.secret.r === S.round && S.secret.h === S.v.hand)) toHost('sync');
  if (GAME === 'boom' && S.v && S.me >= 0 && S.secret && S.secret.sv !== S.v.sv[S.me]) { /* 手牌版本落後，跟房主要 */ toHost('sync'); }
  if (IS_RICHMAN) richmanSeatFix(v);
  writeState();
}
/* 地產大亨中途進房會被排觀戰（spec）：開打中自動接管一個純電腦位置上場（資產不變，遊戲本來就有的功能）；
   等待房間被排觀戰就離開重進一次拿玩家位置（不然下一局房主開局會把觀戰者排除在外）。 */
function richmanSeatFix(v) {
  const mySeat = (v.seats || []).find(s => s && s.id === myId);
  if (!mySeat || !mySeat.spec || S.me >= 0 || S.closed) return;
  if (Date.now() - (S.rmFixAt || 0) < 5000) return;
  if (S.phase === 'playing' && S.v) {
    const seat = S.who.findIndex((w, i) => w.ai && !(S.v.players[i] && S.v.players[i].bankrupt));
    if (seat >= 0) { S.rmFixAt = Date.now(); log('中途加入先觀戰，自動接管電腦位置 ' + seat + '（' + nm(seat) + '）上場'); toHost('takeover', { seat }); }
  } else if (S.phase === 'room') {
    S.rmFixAt = Date.now(); log('在等待房間被排觀戰，離開重進拿玩家位置');
    toHost('bye'); S.joined = false; setTimeout(knock, 900);
  }
}
function elevenTask() {
  const v = S.v, me = S.me;
  const myCards = () => { const h = v.hands[me].slice(); if (S.secret && S.secret.a >= 0) h[0] = S.secret.a; return h; };
  const cardText = c => c < 0 ? '暗牌' : EV.cardOf(c).suit + EV.cardOf(c).label;
  const base = { ply: v.ply, dealer: v.dealer, dealerName: nm(v.dealer), turn: v.turn, deckLeft: v.left,
    players: S.who.map((w, i) => ({ index: i, name: w.name, money: v.money[i], bet: v.bets[i], dealer: i === v.dealer,
      cards: v.hands[i].map(cardText), done: !!v.done[i] })) };
  if (v.phase === 'over') {
    const r = v.results && v.results[me];
    return Object.assign(base, { kind: 'over', need: true, myCards: myCards().map(cardText),
      myPoints: EV.text(EV.points(myCards())), result: r,
      hint: '這局結束，你' + (r ? (r.chips > 0 ? '贏 ' + r.chips : r.chips < 0 ? '輸 ' + (-r.chips) : '不輸不贏') : '') +
        '。準備好下一局：cmd ready（大家都按或時間到自動下一局，換人當莊）；不再玩就 leave、quit' });
  }
  if (me < 0) return Object.assign(base, { kind: 'watching', hint: '這局沒輪到我（中途加入），下一局一起玩' });
  if (v.phase === 'bet') {
    if (v.money[me] < EV.BETS[0]) return Object.assign(base, { kind: 'refill', need: true, hint: '籌碼輸光了：cmd refill 領 1000' });
    if (me === v.dealer) return Object.assign(base, { kind: 'wait', hint: '你當莊，等大家押注' });
    if (v.bets[me]) return Object.assign(base, { kind: 'wait', hint: '已押 ' + v.bets[me] + '，等其他人押注（可改押：cmd bet 10|50|100）' });
    return Object.assign(base, { kind: 'bet', need: true, urgent: true,
      hint: nm(v.dealer) + '當莊，你要押多少？cmd bet 10 或 cmd bet 50 或 cmd bet 100（剩 ' + secLeft() + ' 秒，逾時自動押 10）' });
  }
  // play
  const mine = myCards(), pts = EV.points(mine);
  const info = Object.assign(base, { myCards: mine.map(cardText), myPoints: EV.text(pts),
    bustRisk: '再拿 ' + (EV.safe(mine) ? EV.safe(mine) + ' 點以上會爆' : '什麼都不會爆') });
  if (v.pend === me) {
    const c = S.secret && S.secret.c >= 0 ? S.secret.c : null;
    return Object.assign(info, { kind: 'open', need: true, urgent: true, peekCard: c != null ? cardText(c) : null,
      hint: '你咪到的牌是 ' + (c != null ? cardText(c) : '（還沒送到）') + '，翻開：cmd open（剩 ' + secLeft() + ' 秒，逾時自動翻開）' });
  }
  if (v.turn !== me) return Object.assign(info, { kind: 'wait', hint: '等 ' + nm(v.turn) + (v.pend >= 0 ? ' 咪牌…' : ' 決定…') + '。你的牌 ' + info.myCards.join(' ') + '（' + info.myPoints + '）' });
  return Object.assign(info, { kind: 'hit', need: true, urgent: true,
    hint: '換你了，你的牌 ' + info.myCards.join(' ') + '（' + info.myPoints + '，' + info.bustRisk + '）。補牌：cmd hit；停牌：cmd stand（剩 ' + secLeft() + ' 秒，逾時自動停牌）' });
}

function boomTask() {
  const v = S.v, me = S.me, hand = (S.secret && S.secret.hand) || [];
  const cname = k => BM.CARDS[k] ? BM.CARDS[k][0] : k;
  const counts = {}; hand.forEach(k => counts[k] = (counts[k] || 0) + 1);
  const base = { ply: v.ply, deckLeft: v.deck, bombsLeft: v.bombs, turn: v.turn, turnsLeft: v.left,
    myHand: hand.map(k => ({ kind: k, name: cname(k) })), myHandText: Object.keys(counts).map(k => cname(k) + '×' + counts[k]).join('、') || '（沒牌）',
    peek: S.secret && S.secret.peek ? S.secret.peek.map(cname) : null,
    players: S.who.map((w, i) => ({ index: i, name: w.name, cards: v.cnt[i], alive: !!v.alive[i] })),
    discardTop: v.top ? cname(v.top) : null, discardKinds: (v.pile || []).map(cname) };
  if (S.phase === 'over' || v.phase === 'over') return Object.assign(base, { kind: 'over', need: false,
    winner: nm(v.winner), hint: '這局結束，' + nm(v.winner) + ' 贏了。等房主再開一局，不再玩就 leave、quit' });
  if (me < 0 || !v.alive[me]) return Object.assign(base, { kind: 'watching', hint: '你出局了（或中途加入），看大家玩完，下一局一起玩' });
  if (v.phase === 'nope' && v.pend) {
    const a = v.pend, on = a.n % 2 === 0;
    const what = nm(a.p) + ' 出了 ' + a.cards.map(cname).join('＋') + (a.to >= 0 ? '，對 ' + nm(a.to) : '') + (a.n ? '，已被喊休想 ' + a.n + ' 次（目前' + (on ? '有效' : '被擋掉') + '）' : '');
    if (BM.canNope(v, hand, me)) return Object.assign(base, { kind: 'nope', need: true, urgent: true, pend: a,
      hint: '⚡ ' + what + '。你有休想，要擋嗎？cmd nope（只剩約 ' + secLeft() + ' 秒，不擋就等時間過）' });
    return Object.assign(base, { kind: 'wait', pend: a, hint: what + '，等大家喊休想（約 ' + secLeft() + ' 秒）' });
  }
  if (v.phase === 'give' && v.give) {
    if (v.give.p === me) return Object.assign(base, { kind: 'give', need: true, urgent: true,
      hint: nm(v.give.to) + ' 用恩惠跟你要一張牌，你的手牌：' + base.myHandText + '。給哪張：cmd give <牌代號>（剩 ' + secLeft() + ' 秒，逾時自動給最不重要的）' });
    return Object.assign(base, { kind: 'wait', hint: '等 ' + nm(v.give.p) + ' 挑一張牌給 ' + nm(v.give.to) });
  }
  if (v.phase === 'bomb') {
    if (v.turn === me) return Object.assign(base, { kind: 'place', need: true, urgent: true,
      hint: '💣 你摸到爆炸貓！拆除自動用掉，把炸彈放回牌堆哪裡：cmd place 0（最上面，下一個人摸到）、cmd place ' + v.deck + '（最下面）、cmd place -1（隨便）（剩 ' + secLeft() + ' 秒）' });
    return Object.assign(base, { kind: 'wait', hint: nm(v.turn) + ' 摸到爆炸貓，用拆除把炸彈放回去…' });
  }
  if (v.phase === 'boom') return Object.assign(base, { kind: 'wait', hint: '💥 ' + nm(v.turn) + ' 爆炸出局！' });
  if (v.turn !== me) return Object.assign(base, { kind: 'wait', hint: '等 ' + nm(v.turn) + ' 出牌或摸牌。你的手牌：' + base.myHandText });
  // my turn play
  const opts = [];
  ['attack', 'skip', 'favor', 'shuffle', 'future'].forEach(k => { if (counts[k]) opts.push('cmd play ' + k + (k === 'favor' ? ' <對象編號>' : '') + '（' + cname(k) + '）'); });
  Object.keys(counts).forEach(k => {
    if (counts[k] >= 2 && BM.combo([k, k])) opts.push('cmd play ' + k + ',' + k + ' <對象編號>（兩張' + cname(k) + '隨機抽一張）');
    if (counts[k] >= 3 && BM.combo([k, k, k])) opts.push('cmd play ' + k + ',' + k + ',' + k + ' <對象編號> <想要的牌代號>（三張指定要牌）');
  });
  const kinds = Object.keys(counts);
  if (kinds.length >= 5 && v.pile.length) opts.push('cmd play <五張不同牌代號逗號分隔> 0 <棄牌堆想要的牌>（五張不同從棄牌堆拿一張）');
  return Object.assign(base, { kind: 'play', need: true, urgent: true, options: opts,
    hint: '換你了（還要玩 ' + v.left + ' 回合），手牌：' + base.myHandText + '。牌堆剩 ' + v.deck + ' 張、炸彈 ' + v.bombs + ' 顆' +
      (base.peek ? '，你偷看過上面是：' + base.peek.join('、') : '') +
      '。摸牌結束回合：cmd drawcard' + (opts.length ? '；或出牌：' + opts.join('；') : '') + '（剩 ' + secLeft() + ' 秒，逾時自動摸牌）' });
}

/* 大老二／白癡大老二 */
function gotBig2View(view) {
  if (!view || !Array.isArray(view.seats)) return;
  delete view.snap; // 含四家手牌，絕不留
  if (S.leftRoom) return; // 已 leave：房主補送的 view 不能把 joined 復活
  if (view.spectator) closeRoom('被安排成觀戰了（房間已開打或坐滿），bot 不觀戰偷看', '告訴家人等下一局開始前再重新邀請');
  // ready 只算「這一局結算時自己按的」：換局、離開結算、或剛進結算都先清掉，
  // 只有 cmd ready 能再設 true（ping 帶的 ready 房主會照單全收，見 big2.js b2-ping）
  if (view.round !== S.round || view.phase !== S.phase) { S.readyFlag = false; S.readyRound = -1; }
  S.joined = true; S.v = view; S.phase = view.phase; S.round = view.round;
  S.roomName = String(view.roomName || S.roomName).slice(0, 16);
  S.hostId = view.hostId || S.hostId; S.me = view.mySeat; S.epoch = S.epoch; // epoch 由訊息外層帶
  S.who = view.seats.map(s => ({ id: s.cid || '', name: s.name, ai: !!s.ai, off: !s.connected && !s.empty }));
  S.seats = view.seats.map(s => ({ id: s.cid || '', name: s.name, on: !s.empty && (s.ai || s.connected) }));
  if (S.mine && S.mine.sig !== big2Sig()) S.mine = null;
  writeState();
}
function big2Sig() { const v = S.v; return v ? v.round + '/' + v.turn + '/' + (v.hand || []).length + '/' + (v.current ? v.current.cards.join(',') : '-') : ''; }
function big2Task() {
  const v = S.v, me = S.me;
  const cn = id => B2E.cardName(id);
  const base = { variant: v.variant, amounts: v.amounts, mySeat: me, turn: v.turn,
    myHand: (v.hand || []).map(id => ({ id, name: cn(id) })),
    myHandText: (v.hand || []).slice().sort(B2E.cmpCardAsc).map(cn).join(' '),
    current: v.current ? { seat: v.currentSeat, by: nm(v.currentSeat), cards: v.current.cards.map(cn), label: v.current.detail || v.current.label,
      connect: v.current.connect ? { fromSeat: v.current.connect.fromSeat } : null } : null,
    players: v.seats.map((s, i) => ({ index: i, name: s.name, cards: s.count, money: s.money, ai: !!s.ai, connected: !!s.connected })) };
  if (v.phase === 'lobby') return Object.assign(base, { kind: 'room', hint: '在房間等房主開始（' + GAME_NAME + '）' });
  if (v.phase === 'settled') {
    const st = v.settle;
    return Object.assign(base, { kind: 'over', need: true, settle: st,
      hint: '這局結束，' + (st ? nm(st.winner) + ' 贏了' : '') + '。準備好下一局：cmd ready；不再玩就 leave、quit' });
  }
  if (v.draw) return Object.assign(base, { kind: 'wait', hint: '抓位中…' });
  if (v.turn !== me) return Object.assign(base, { kind: 'wait',
    hint: '等 ' + nm(v.turn) + ' 出牌' + (v.current ? '（桌上：' + nm(v.currentSeat) + ' 的 ' + v.current.cards.map(cn).join(' ') + '，' + base.current.label + '）' : '（領出）') + '。你的手牌：' + base.myHandText });
  const cur = v.current ? B2E.classify(v.current.cards) : null;
  let opts = B2E.hintOptions(v.hand, cur, v.firstPlay).map(o => ({ cards: o.cards.map(cn), label: o.detail || o.label, cmd: 'cmd play ' + o.cards.map(cn).join(' ') }));
  let conn = [];
  if (IS_IDIOT && v.current && v.current.cards.length < 5)
    conn = B2E.connectHintOptions(v.hand, cur).map(o => ({ cards: (o.connect ? o.connect.added : o.cards).map(cn), label: o.detail || o.label,
      cmd: 'cmd connect ' + (o.connect ? o.connect.added : o.cards).map(cn).join(' ') }));
  return Object.assign(base, { kind: 'play', need: true, legalPlays: opts.slice(0, 12), legalConnects: conn.slice(0, 12),
    hint: '換你了，你的手牌：' + base.myHandText + '。' +
      (v.current ? '桌上是 ' + nm(v.currentSeat) + ' 的 ' + v.current.cards.map(cn).join(' ') + '（' + base.current.label + '），要壓過它，或 cmd pass 不要' : '你領出' + (v.firstPlay ? '（第一手要含梅花3）' : '')) +
      (conn.length ? '；也可以接牌（cmd connect <牌>，合法接法看 legalConnects）' : '') +
      '。出牌：cmd play <牌，例如 ♠3 ♥3>，合法牌型看 legalPlays（提示清單只是合法選項，自己決定出哪組）' });
}
function parseBig2Cards(list) {
  const suitMap = { '♣': 0, '♦': 1, '♥': 2, '♠': 3, c: 0, d: 1, h: 2, s: 3 };
  const ids = [];
  for (const raw of list) {
    const t = String(raw).trim(); if (!t) continue;
    if (/^\d+$/.test(t) && S.v && S.v.hand.includes(Number(t))) { ids.push(Number(t)); continue; }
    const m = /^([♣♦♥♠cdhs])\s*(10|[3-9JQKA2])$/i.exec(t) || /^(10|[3-9JQKA2])\s*([♣♦♥♠cdhs])$/i.exec(t);
    if (!m) return null;
    const suitCh = /[♣♦♥♠cdhs]/i.test(m[1]) && m[1].length === 1 && isNaN(m[1]) ? m[1] : m[2];
    const rankCh = suitCh === m[1] ? m[2] : m[1];
    const rank = rankCh === 'A' || rankCh === 'a' ? 14 : rankCh === '2' ? 15 : rankCh === 'J' || rankCh === 'j' ? 11 :
      rankCh === 'Q' || rankCh === 'q' ? 12 : rankCh === 'K' || rankCh === 'k' ? 13 : Number(rankCh);
    ids.push(B2E.cardId(rank, suitMap[suitCh.toLowerCase()] != null ? suitMap[suitCh.toLowerCase()] : suitMap[suitCh]));
  }
  return ids;
}

/* 麻將 */
function gotMjLobby(msg) {
  delete msg.backup;
  S.joined = true; if (!S.v) S.phase = 'lobby';
  S.roomName = String(msg.roomName || S.roomName).slice(0, 16);
  if (msg.roomCode) S.roomCode = msg.roomCode;
  S.lobbySeats = msg.seats || [];
  S.who = S.lobbySeats.map(s => ({ id: s.clientId || '', name: s.name, ai: !!s.ai, off: s.connected === false }));
  S.seats = S.lobbySeats.map(s => ({ id: s.clientId || '', name: s.name, on: !!s.clientId || !!s.ai }));
  const i = S.lobbySeats.findIndex(s => s.clientId === myId);
  if (i >= 0) S.identity = i;
  writeState();
}
function gotMjView(msg) {
  delete msg.backup;
  const view = msg.view; if (!view || !Array.isArray(view.players)) return;
  if (msg.seq != null && S.lastSeq != null && msg.seq < S.lastSeq && !msg.force) return;
  if (msg.seq != null) S.lastSeq = msg.seq;
  S.joined = true; S.v = view; S.me = view.seat; S.round = view.handNumber || S.round;
  S.mjAutoplay = !!(view.players[view.seat] && view.players[view.seat].autoplay);
  S.phase = (view.phase === 'over' || view.phase === 'matchOver') ? 'over' : 'playing';
  S.who = view.players.map(p => ({ id: '', name: p.name, ai: !!p.isAI, off: !p.connected }));
  S.seats = view.players.map(p => ({ id: '', name: p.name, on: true }));
  if (msg.ack && S.pendingMj && msg.ack === S.pendingMj.id) S.pendingMj = null;
  writeState();
}
function mjTask() {
  const v = S.v, me = S.me, tn = t => MJ.tileName(t);
  const meldText = m => m.hidden ? '暗槓（蓋著）' :
    ({ chi: '吃', pong: '碰', kong: '槓', ankong: '暗槓', addkong: '加槓' }[m.type] || m.type) + ' ' + m.tiles.map(t => t == null ? '蓋' : tn(t)).join('');
  const rel = ['自己', '下家', '對家', '上家'];
  const players = v.players.map((p, i) => ({ index: i, rel: rel[(i - me + 4) % 4], name: p.name, score: p.score,
    wind: p.seatWind, dealer: p.isDealer, handCount: p.handCount, ai: !!p.isAI, autoplay: !!p.autoplay,
    melds: p.melds.map(meldText), flowers: p.flowers.map(tn), discards: p.discards.map(tn) }));
  const board = players.map(p => p.rel + ' ' + p.name + '（' + p.wind + (p.dealer ? '・莊' : '') + '，' + p.score + '分，剩' + p.handCount + '張）' +
    (p.melds.length ? ' 門前：' + p.melds.join('、') : '') + (p.flowers.length ? ' 花：' + p.flowers.join('') : '') +
    '\n  棄牌：' + (p.discards.join(' ') || '（無）')).join('\n');
  const autoNote = players[me] && players[me].autoplay ? '⚠️ 電腦代打中，先 node cmd.js autoplay off 接手再操作。' : '';
  const base = { autoplay: !!(players[me] && players[me].autoplay),
    ply: (v.wallRemaining != null ? 1000 - v.wallRemaining : 0) + '/' + v.phase + '/' + v.current,
    roundLabel: v.roundLabel, wallRemaining: v.wallRemaining, current: v.current, players, boardText: board,
    myHand: v.myHand.map(t => ({ tile: t, name: tn(t) })), myHandText: v.myHand.map(tn).join(' '),
    drawnTile: v.drawnTile != null ? tn(v.drawnTile) : null,
    lastDiscard: v.lastDiscard ? { tile: tn(v.lastDiscard.tile), from: v.lastDiscard.from, by: nm(v.lastDiscard.from) } : null,
    waitHint: (v.waitHint || []).map(w => ({ tile: tn(w.tile), remaining: w.remaining })) };
  if (S.phase === 'over') {
    const st = v.settlement;
    return Object.assign(base, { kind: 'over', need: true, settlement: st, next: v.next || null,
      hint: '這一局結束' + (st && st.winner != null ? '，' + nm(st.winner) + ' 胡了' : '（流局）') +
        '。準備好下一局：cmd ready（大家都按才開始）；不再玩就 leave、quit' });
  }
  if (v.claimOptions) {
    const o = v.claimOptions, acts = [];
    if (o.hu) acts.push('cmd hu（胡！）');
    if (o.pong) acts.push('cmd pong（碰）');
    if (o.kong) acts.push('cmd kong（槓）');
    if (o.chi) o.chi.forEach(pr => acts.push('cmd chi ' + pr.map(tn).join(' ') + '（吃）'));
    acts.push('cmd pass（不要）');
    return Object.assign(base, { kind: 'claim', need: true, urgent: true, claimOptions: o, claimTile: v.claimTile != null ? tn(v.claimTile) : null,
      hint: autoNote + '⚡ ' + (v.phase === 'robkong' ? '有人加槓 ' : nm(v.lastDiscard ? v.lastDiscard.from : -1) + ' 打了 ') +
        (v.claimTile != null ? tn(v.claimTile) : '') + '，你可以：' + acts.join('、') +
        '。你的手牌：' + base.myHandText + '（沒有倒數，但大家在等你，快決定）' });
  }
  if (v.myTurn) {
    const o = v.selfOptions || {}, acts = ['cmd discard <牌>（打牌）'];
    if (o.hu) acts.unshift('cmd hu（自摸！）');
    (o.ankong || []).forEach(t => acts.push('cmd ankong ' + tn(t) + '（暗槓）'));
    (o.addkong || []).forEach(idx => acts.push('cmd addkong ' + idx + '（加槓第 ' + idx + ' 組碰）'));
    return Object.assign(base, { kind: 'discard', need: true, urgent: true, selfOptions: o,
      hint: autoNote + '換你打牌，手牌：' + base.myHandText + (base.drawnTile ? '（剛摸 ' + base.drawnTile + '）' : '') +
        '。可以：' + acts.join('、') + (base.waitHint.length ? '。聽牌提示：' + base.waitHint.map(w => w.tile + '剩' + w.remaining).join('、') : '') });
  }
  return Object.assign(base, { kind: 'wait',
    hint: '等 ' + nm(v.current) + ' 打牌（' + v.roundLabel + '，可摸剩 ' + v.wallRemaining + ' 張）。你的手牌：' + base.myHandText });
}
function parseTile(s) {
  const t = String(s || '').trim();
  if (/^\d+$/.test(t) && Number(t) < 42) return Number(t);
  for (let i = 0; i < 42; i++) if (MJ.tileName(i) === t) return i;
  const m = /^([一二三四五六七八九1-9])(萬|筒|餅|條|条)$/.exec(t);
  if (m) {
    const n = '一二三四五六七八九'.indexOf(m[1]) >= 0 ? '一二三四五六七八九'.indexOf(m[1]) : Number(m[1]) - 1;
    return n + (m[2] === '萬' ? 0 : m[2] === '條' || m[2] === '条' ? 18 : 9);
  }
  const winds = { '東': 27, '南': 28, '西': 29, '北': 30, '東風': 27, '南風': 28, '西風': 29, '北風': 30, '中': 31, '紅中': 31, '發': 32, '發財': 32, '白': 33, '白皮': 33 };
  return winds[t] != null ? winds[t] : -1;
}


function searchingHint() {
  const sec = Math.round((Date.now() - S.startedAt) / 1000);
  return '在大廳找' + GAME_NAME + '房間' + (wantRoomName ? '「' + wantRoomName + '」' : '') +
    (wantHostName ? '（房主「' + wantHostName + '」）' : '') + '，已找 ' + sec + ' 秒。' +
    (S.searchNote ? S.searchNote + '。' : '') +
    '下一步：確認家人房間還開著、遊戲和房名和邀請寫的一樣；找滿 ' + Math.round(SEARCH_TIMEOUT_MS / 1000) +
    ' 秒還找不到會停下來回報，請家人重新開房再邀請一次，不要亂進別人的房';
}

/* 吹牛骰子：只看自己的骰子（secret 裡別人一律 null，開盅公布後才有 v.dice） */
function diceTask() {
  const v = S.v, me = S.me;
  const mine = (S.secret && S.secret.r === S.round && S.secret.h === v.hand && S.secret.d && S.secret.d[me]) || null;
  const base = { hand: v.hand, turn: v.turn, left: v.left, totalDice: BL.total(v),
    bid: v.bid ? { q: v.bid.q, f: v.bid.f, by: nm(v.bid.p) } : null,
    hist: (v.hist || []).map(h => ({ by: nm(h[0]), q: h[1], f: h[2] })),
    myDice: mine, players: S.who.map((w, i) => ({ index: i, name: w.name, left: v.left[i], ai: !!w.ai })) };
  if (S.phase === 'over' || v.phase === 'over') return Object.assign(base, { kind: 'over', need: false,
    winner: nm(v.winner), allDice: v.dice, hint: '這局結束，' + nm(v.winner) + ' 贏了。等房主再開一局，不再玩就 leave、quit' });
  if (v.phase === 'show') return Object.assign(base, { kind: 'show', allDice: v.dice,
    hint: '開盅：' + nm(v.show.by) + ' 抓 ' + nm(v.show.p) + ' 喊的 ' + v.show.q + ' 個 ' + v.show.f +
      '，實際 ' + v.show.count + ' 個，' + nm(v.show.loser) + ' 少一顆。等下一輪重搖' });
  if (me < 0 || !v.left[me]) return Object.assign(base, { kind: 'watching', hint: '你出局了（或中途加入），看大家玩，不要爆料別人的骰子' });
  if (!mine) return Object.assign(base, { kind: 'wait', hint: '等房主發你的骰子…' });
  if (v.turn !== me) return Object.assign(base, { kind: 'wait',
    hint: '等 ' + nm(v.turn) + ' 喊。你的骰子：' + mine.join('、') + (v.bid ? '；目前喊 ' + v.bid.q + ' 個 ' + v.bid.f : '；還沒人喊') });
  const min = BL.minBid(v);
  return Object.assign(base, { kind: 'bid', need: true, urgent: true, minBid: min,
    hint: '換你了，你的骰子：' + mine.join('、') + '（1 點百搭）。' +
      (v.bid ? '目前 ' + nm(v.bid.p) + ' 喊 ' + v.bid.q + ' 個 ' + v.bid.f + '，不信就 cmd call 抓；要喊更大：cmd bid <幾個> <幾點>' +
        (min ? '（最小能喊 ' + min.q + ' 個 ' + min.f + '）' : '（不能再喊大了，只能抓）')
        : '你先喊：cmd bid <幾個> <幾點>，例如 cmd bid ' + Math.max(1, Math.round(BL.total(v) / 3)) + ' 5') +
      '（剩 ' + secLeft() + ' 秒，逾時自動喊最小的）' });
}

/* 駱駝大賽：全公開資訊（別人猜冠軍/墊底只看得到有沒有猜，看不到猜哪隻） */
function camelTask() {
  const v = S.v, me = S.me;
  const pos = {}; Object.keys(v.stacks || {}).forEach(k => (v.stacks[k] || []).forEach(c => { pos[c] = Number(k); }));
  const camels = CM.CAMELS.map(c => ({ id: c, name: CM.NAMES[c], pos: pos[c], rank: (v.ranking || []).indexOf(c) >= 0 ? v.ranking.indexOf(c) + 1 : null,
    crazy: CM.CRAZY.includes(c), ticketLeft: v.tickets && v.tickets[c] ? v.tickets[c][0] || 0 : 0 }));
  const base = { leg: v.leg, turn: v.turn, turnName: nm(v.turn), camels, ranking: (v.ranking || []).map(c => CM.NAMES[c]),
    stacks: v.stacks, diceLeft: (v.diceLeft || []).map(c => CM.NAMES[c]), rolled: (v.rolled || []).map(r => ({ camel: CM.NAMES[r.camel], value: r.value, by: nm(r.by) })),
    bets: (v.bets || []).map(b => ({ by: nm(b.p), camel: CM.NAMES[b.camel], value: b.value })),
    tiles: Object.keys(v.tiles || {}).map(k => ({ pos: Number(k), by: nm(v.tiles[k].p), dir: v.tiles[k].dir })),
    champGuessedBy: (v.champ || []).map(x => nm(x.p)), loserGuessedBy: (v.loser || []).map(x => nm(x.p)),
    players: S.who.map((w, i) => ({ index: i, name: w.name, coins: v.coins[i], ai: !!w.ai })) };
  if (S.phase === 'over' || v.phase === 'final') return Object.assign(base, { kind: 'over', need: false,
    final: v.final ? { champ: CM.NAMES[v.final.champ], loser: CM.NAMES[v.final.loser], winner: nm(v.final.winner), coins: v.final.coins } : null,
    hint: '比賽結束，冠軍 ' + (v.final ? CM.NAMES[v.final.champ] : '') + '、墊底 ' + (v.final ? CM.NAMES[v.final.loser] : '') + '。等房主結算揭曉/再開一局，不再玩就 leave、quit' });
  if (v.phase === 'legEnd') return Object.assign(base, { kind: 'legEnd', legResult: v.legResult,
    hint: '本段結束，領先 ' + (v.legResult ? CM.NAMES[v.legResult.leader] : '') + '，結算中；已自動確認，等其他真人確認後進下一段' });
  if (me < 0) return Object.assign(base, { kind: 'watching', hint: '你中途加入，先看大家玩，下一局一起' });
  if (v.turn !== me) return Object.assign(base, { kind: 'wait', hint: '等 ' + nm(v.turn) + ' 行動。目前名次：' + base.ranking.join(' > ') + '；你的金幣 ' + v.coins[me] });
  const myChampN = (v.champ || []).filter(x => x.p === me).length, myLoserN = (v.loser || []).filter(x => x.p === me).length;
  const myGuessed = S.camelGuesses || { champ: [], loser: [] };
  return Object.assign(base, { kind: 'act', need: true, urgent: true, myCoins: v.coins[me],
    canGuessChamp: myChampN < 5, canGuessLoser: myLoserN < 5, myGuesses: myGuessed,
    hint: '換你了，金幣 ' + v.coins[me] + '，名次：' + base.ranking.join(' > ') + '。選一個：' +
      'cmd bet <駱駝>（下注本段領先，票面看 camels.ticketLeft，猜中領先得票面、第二得1、其他扣1）；' +
      'cmd roll（擲骰，隨機一隻走1-3格，你得1金幣）；' +
      'cmd tile <格2-15> <+1或-1>（放加速/減速板，駱駝踩到你得1金幣，不可放有駱駝/相鄰有別人板/已有板的格）；' +
      (myChampN < 5 ? 'cmd guess champ <駱駝>（猜最終冠軍，五隻每隻可各押一次、可多次押不同駱駝，已押 ' + myChampN + ' 隻' + (myGuessed.champ.length ? '：' + myGuessed.champ.map(c => CM.NAMES[c]).join('、') : '') + '）；' : '') +
      (myLoserN < 5 ? 'cmd guess loser <駱駝>（猜最終墊底，五隻每隻可各押一次、可多次押不同駱駝，已押 ' + myLoserN + ' 隻' + (myGuessed.loser.length ? '：' + myGuessed.loser.map(c => CM.NAMES[c]).join('、') : '') + '）；' : '') +
      '駱駝代號 red/blue/yellow/green/purple（黑白逆行不可下注/猜）。剩 ' + secLeft() + ' 秒，逾時電腦代打' });
}
function camelId(x) {
  const t = String(x || '').trim().toLowerCase();
  if (CM.NORMAL.includes(t)) return t;
  const zh = { '紅': 'red', '藍': 'blue', '黃': 'yellow', '綠': 'green', '紫': 'purple' };
  return zh[t.replace(/駱駝$/, '')] || null;
}
/* 地產大亨：卡片全公開（view 給所有人手牌），state 也照公開給 */
const RM_GOD_TEXT = {
  wealth: '財神：過起點薪水雙倍、免付過路費', fortune: '福神：自己回合開始抽一張卡、蓋房半價、踩命運變機會',
  land: '土地公：停在有地主的地自動免費蓋一級（自己的也算）', poor: '窮神：過起點沒薪水、付過路費雙倍',
  unlucky: '衰神：請到當下丟掉一半卡片、蓋房一半機率失敗且錢照扣'
};
const RM_CARD_USE = {
  dice: '遙控骰子：代替擲骰，自己指定步數（1顆骰房間1～6步、2顆2～12步，cmd card dice <步數>，擲骰前用）',
  roadblock: '路障：指定一格放路障，任何人前進踩到就停在那格，包含自己（cmd card roadblock <格號或地名>，不可放起點）',
  turtle: '烏龜卡：指定一人（可含自己）連續 3 個自己回合每回合只能走 1 步（cmd card turtle <玩家編號或名字>）',
  stay: '停留卡：行動前用，原地停留一回合結束、不擲骰、不觸發腳下格（cmd card stay；監獄/醫院中不可用，烏龜不扣、神明照扣）',
  demolish: '拆屋卡：拆別人一塊有房的地一級（cmd card demolish <格號或地名>）',
  deed: '購地卡：只能買你站著的這塊別人的地（行動前自己用，不自動詢問），有房子連房子一起買，總價＝地價＋建築價值（cmd card deed，不用指定格）',
  seal: '查封卡：查封別人一塊地 3 回合不收租（cmd card seal <格號或地名>）',
  free: '免費卡：停別人地跳出問，cmd free 免付、cmd decline 照付（不可手動用）',
  equalize: '均富卡：全場未破產的人現金平均（cmd card equalize）',
  steal: '搶奪卡：隨機搶別人一張卡（cmd card steal <玩家編號或名字>）',
  pardon: '免罪卡：立刻出監獄/醫院（cmd pardon 或 cmd card pardon）',
  sendgod: '請神送神卡：送走自己的窮神/衰神，或請指定好神（cmd card sendgod send／cmd card sendgod invite wealth|fortune|land，省略=隨機一位可請的；在地圖上/已附身/冷卻/沒勾選的請不到）',
  trap: '陷害卡：指定一人進監獄（cmd card trap <玩家編號或名字>）',
  missile: '飛彈卡：打任一格，格上的人送醫院1回合、建築夷為平地（cmd card missile <格號或地名>）'
};
function rmTileText(v, i) {
  const t = v.tiles[i];
  if (t.type !== 'land') return i + '.' + t.name + (t.type === 'start' && RM.salaryOf ? '（經過或停下領 $' + RM.salaryOf(v) + '＝初始資金15%，財神雙倍、窮神不領）' : '');
  return i + '.' + t.name + '（' + t.districtName + '，地價' + t.price +
    (t.owner < 0 ? '，空地' : '，' + nm(t.owner) + '的' + (t.level ? ' ' + t.level + '級房' : '') + ' 過路費' + RM.rentOf(v, i, S.me >= 0 ? S.me : null) + (t.owner !== S.me && S.me >= 0 && v.players[S.me] && v.players[S.me].pos === i && RM.deedPriceOf ? ' 購地卡總價' + RM.deedPriceOf(v, t).total + '（你站這格，cmd card deed 可買）' : '')) +
    (t.sealed > 0 ? '，查封中剩' + t.sealed + '回合' : '') + '）';
}
function rmDistrict(v, tile) {
  const lands = v.tiles.map((t, i) => ({ t, i })).filter(x => x.t.type === 'land' && x.t.district === tile.district);
  return { name: tile.districtName, total: lands.length,
    mine: lands.filter(x => x.t.owner === S.me).length,
    tiles: lands.map(x => ({ pos: x.i, name: x.t.name, price: x.t.price, owner: x.t.owner, ownerName: x.t.owner < 0 ? null : nm(x.t.owner), level: x.t.level })) };
}
function rmEventText(e) {
  const who = e.seat != null ? nm(e.seat) : '';
  const map = {
    dice: () => who + ' 擲出 ' + (e.dice || []).join('+') + '=' + e.steps + (e.doubles ? '（同點再擲）' : ''),
    move: () => who + ' 走到第 ' + e.to + ' 格' + (e.blocked ? '（被路障擋下）' : ''),
    buy: () => who + ' 買下 ' + e.name + '（$' + e.price + '）',
    build: () => who + ' 在 ' + e.name + ' 蓋到 ' + e.level + ' 級（$' + (e.cost || 0) + '）',
    buildFail: () => who + ' 在 ' + e.name + ' 蓋房失敗（衰神，錢照扣）',
    decline: () => who + ' 放棄' + (e.kind === 'buy' ? '買地' : '蓋房'),
    rent: () => who + ' 付過路費 $' + e.amount + ' 給 ' + nm(e.owner),
    rentFree: () => who + ' 免付過路費' + (e.reason === 'wealth' ? '（財神）' : '（免費卡）'),
    rentSealed: () => who + ' 踩到查封中的地，不用付租',
    passStart: () => who + ' 過起點領薪水 $' + e.amount,
    god: () => who + ' 請到' + RM.GOD_NAMES[e.god],
    godSteal: () => who + ' 搶走 ' + nm(e.from) + ' 的' + RM.GOD_NAMES[e.god],
    godLeave: () => who + ' 的' + RM.GOD_NAMES[e.god] + '離開了',
    godAppear: () => RM.GOD_NAMES[e.god] + '出現在第 ' + e.pos + ' 格',
    jail: () => who + ' 進監獄', hospital: () => who + ' 進醫院',
    serveJail: () => who + ' 服刑一回合（剩 ' + e.left + '）',
    serveHospital: () => who + ' 住院一回合（醫藥費 $' + e.fee + '）',
    bail: () => who + ' 保釋出獄', pardon: () => who + ' 用免罪卡出來了',
    cardUse: () => who + ' 用了' + RM.CARD_NAMES[e.card],
    cardDraw: () => who + ' 抽了一張卡（' + ({start:'開局',startCards:'開局自選卡',passStart:'經過起點',chanceTile:'停在機會格',chance:'機會事件',fortune:'福神附身'}[e.reason]||'抽卡') + '）',
    cardFull: () => who + ' 手牌滿了抽不到卡（' + ({passStart:'經過起點',chanceTile:'停在機會格',chance:'機會事件',fortune:'福神附身'}[e.reason]||'抽卡') + '）',
    cardDiscard: () => who + ' 丟棄了' + RM.CARD_NAMES[e.card],
    shopBuy: () => who + ' 在商店買了' + RM.CARD_NAMES[e.card] + ' $' + e.amount,
    shopSell: () => who + ' 在商店賣了' + RM.CARD_NAMES[e.card] + ' $' + e.amount,
    missile: () => who + ' 飛彈打中 ' + e.name + ((e.victims||[]).length ? '，' + e.victims.map(i=>nm(i)).join('、') + ' 送醫院' : ''),
    bankrupt: () => who + ' 破產了', tax: () => who + ' 繳稅 $' + e.amount,
    chance: () => who + ' 踩到機會', fate: () => who + ' 踩到命運',
    roadblockHit: () => who + ' 踩到路障停下', threeDoubles: () => who + ' 連三次同點進監獄',
    over: () => '比賽結束，' + nm(e.winner) + ' 贏了'
  };
  return map[e.type] ? map[e.type]() : null;
}
function richmanTask() {
  const v = S.v, me = S.me;
  const players = v.players.map((p, i) => ({ index: i, name: nm(i), ai: !!(S.who[i] && S.who[i].ai), bot: !!(S.who[i] && S.who[i].bot),
    cash: p.cash, assets: p.assets, total: p.cash + p.assets, color: p.color || null, pos: p.pos, posName: v.tiles[p.pos] ? v.tiles[p.pos].name : '',
    god: p.god ? RM.GOD_NAMES[p.god.type] : null, godLeft: p.god ? p.god.left : 0,
    jail: p.jail, hospital: p.hospital, turtle: p.turtle === true ? 1 : (p.turtle | 0), bankrupt: !!p.bankrupt, cardCount: p.cardCount,
    cards: Array.isArray(p.cards) ? p.cards.map(c => ({ card: c, name: RM.CARD_NAMES[c] })) : [],
    lands: v.tiles.filter(t => t.type === 'land' && t.owner === i).length }));
  const tiles = v.tiles.map((t, i) => ({ pos: i, name: t.name, type: t.type, district: t.district, districtName: t.districtName,
    price: t.price, owner: t.owner, ownerName: t.owner < 0 ? null : nm(t.owner), level: t.level, sealed: t.sealed,
    rent: t.type === 'land' && t.owner >= 0 ? RM.rentOf(v, i, me >= 0 ? me : null) : null,
    districtComplete: t.type === 'land' ? RM.districtComplete(v, t) : false }));
  const mine = me >= 0 ? v.players[me] : null;
  const myCards = mine && Array.isArray(mine.cards) ? mine.cards.map(c => ({ card: c, name: RM.CARD_NAMES[c], use: RM_CARD_USE[c] })) : [];
  const myLands = me >= 0 ? tiles.filter(t => t.owner === me) : [];
  let pending = null;
  if (v.pending) {
    const t = v.tiles[v.pending.tile], d = rmDistrict(v, t);
    pending = { kind: v.pending.kind, tile: v.pending.tile, name: t.name, district: d, rent: v.pending.rent || null, owner: v.pending.owner,
      price: v.pending.price || null, cost: v.pending.cost || null, level: t.level,
      rentNow: RM.rentOf(v, v.pending.tile, null),
      rentAfterBuy: v.pending.kind === 'buy' ? Math.round(RM.priceOf(v, t) * 0.1 * RM.RENT_MULT[0] * ((d.mine + 1 === d.total) ? 2 : 1) / 10) * 10 : null,
      rentAfterBuild: v.pending.kind === 'upgrade' ? Math.round(RM.priceOf(v, t) * 0.1 * RM.RENT_MULT[Math.min(4, t.level + 1)] * (RM.districtComplete(v, t) ? 2 : 1) / 10) * 10 : null };
  }
  const legalCmds = [];
  if (me >= 0 && v.turn === me && v.phase !== 'over' && mine && !mine.bankrupt) {
    if (v.phase === 'roll') {
      legalCmds.push(mine.jail > 0 ? 'cmd roll（服刑一回合，不能保釋）' : mine.hospital > 0 ? 'cmd roll（住院一回合，付醫藥費 $500）' : 'cmd roll（擲骰，顆數照房間設定）');
      if ((mine.jail > 0 || mine.hospital > 0) && mine.cards.includes('pardon')) legalCmds.push('cmd pardon（用免罪卡出來）');
      if (mine.cards.length) legalCmds.push('cmd discard <卡>（行動前丟棄手牌，不耗回合；滿手丟掉才能再抽）');
    } else if (v.phase === 'act') {
      if (pending && pending.kind === 'buy') legalCmds.push('cmd buy（買 ' + pending.name + ' $' + pending.price + '）', 'cmd decline（不買）');
      if (pending && pending.kind === 'upgrade') legalCmds.push('cmd upgrade（蓋一級房 $' + pending.cost + '）', 'cmd decline（不蓋）');
      if (pending && pending.kind === 'freeCard') legalCmds.push('cmd free（用免費卡免付過路費 $' + pending.rent + '）', 'cmd decline（不用，照付）');
      if (pending && pending.kind === 'pardonUse') legalCmds.push('cmd pardon（用免罪卡出來）', 'cmd decline（不用，照關/住院）');
      if (pending && pending.kind === 'shop') legalCmds.push('cmd shopbuy <卡>（商店買卡，價格看 task.shopPrices）', 'cmd shopsell <卡>（賣卡半價）', 'cmd decline（離開商店）');
    }
    if (v.phase === 'roll')
      myCards.filter(c => c.card !== 'free').forEach(c => legalCmds.push('cmd card ' + c.card + '（' + c.name + '）'));
  }
  const base = { ply: v.ply, gameRound: v.round, roundsTotal: v.rounds, roundsLeft: v.rounds === 0 ? null : Math.max(0, v.rounds - v.round + 1),
    priceMult: RM.normPriceMult ? RM.normPriceMult(v.priceMult) : 1, priceIndex: RM.priceIndexPct ? RM.priceIndexPct(v) : 100,
    startCash: v.startCash, salary: RM.salaryOf ? RM.salaryOf(v) : v.salary,
    godsEnabled: (RM.normGodsEnabled ? RM.normGodsEnabled(v.godsEnabled) : RM.GODS).map(t => RM.GOD_NAMES[t]), diceCount: v.diceCount,
    playerCount: v.playerCount, bankEnabled: !!v.bankEnabled, shopEnabled: v.shopEnabled !== false, aiShopEnabled: v.aiShopEnabled !== false, startCards: v.startCards || null, handMax: RM.HAND_MAX, shopPrices: RM.CARDS.map(c => ({ card: c, name: RM.CARD_NAMES[c], buy: RM.cardPriceOf(v, c), sell: RM.cardSellPriceOf(v, c) })), myColor: mine ? mine.color : null, turn: v.turn, turnName: nm(v.turn), enginePhase: v.phase, dice: v.dice, doubles: v.doubles, extraRolls: v.extraRolls,
    players, tiles, boardText: tiles.map((t, i) => rmTileText(v, i)).join('\n'),
    godsOnMap: (v.godsOnMap || []).map(g => ({ god: RM.GOD_NAMES[g.type], pos: g.pos, posName: v.tiles[g.pos] ? v.tiles[g.pos].name : '' })),
    roadblocks: (v.roadblocks || []).map(r => ({ pos: r.pos, by: nm(r.owner) })),
    myCash: mine ? mine.cash : null, myAssets: mine ? mine.assets : null, myTotal: mine ? mine.cash + mine.assets : null,
    myPos: mine ? mine.pos : null, myPosName: mine && v.tiles[mine.pos] ? v.tiles[mine.pos].name : null,
    myGod: mine && mine.god ? RM.GOD_NAMES[mine.god.type] + '（剩 ' + mine.god.left + ' 回合）' : null,
    myCards, myCardsText: myCards.map(c => c.name).join('、') || '（沒牌）', myLands,
    pending, legal: v.legal || [], legalCmds,
    recentEvents: (v.log || []).slice(-12).map(rmEventText).filter(Boolean).slice(-8) };
  const head = '第 ' + v.round + (v.rounds === 0 ? ' 回合（不限回合）' : '／' + v.rounds + ' 回合') + '，物價指數 ' + base.priceIndex + '（起始 ' + base.priceMult + ' 倍），會出現的神明：' + (base.godsEnabled.join('、') || '無') + '，' +
    players.map(p => p.name + ' 現金$' + p.cash + ' 資產$' + p.assets + ' 在' + p.pos + '.' + p.posName +
      (p.god ? ' ' + p.god : '') + (p.jail ? ' 監獄' + p.jail : '') + (p.hospital ? ' 醫院' : '') + (p.bankrupt ? ' 破產' : '')).join('；') + '。';
  if (S.phase === 'over' || v.phase === 'over') return Object.assign(base, { kind: 'over', need: false,
    standings: (v.standings || []).map(r => ({ rank: r.rank, name: nm(r.seat), cash: r.cash, assets: r.assets, total: r.total })),
    hint: '比賽結束，' + (v.winner >= 0 ? nm(v.winner) + ' 贏了' : '') + '。等房主再開一局，不再玩就 leave、quit' });
  if (me < 0) return Object.assign(base, { kind: 'watching',
    hint: head + '你在觀戰（中途加入會自動接管電腦位置，沒有電腦位置就等下一局）；卡片全公開' });
  if (mine.bankrupt) return Object.assign(base, { kind: 'watching', hint: head + '你破產了，看大家玩完這一局' });
  if (v.turn !== me) return Object.assign(base, { kind: 'wait',
    hint: head + '等 ' + nm(v.turn) + ' 行動。你的現金 $' + mine.cash + '，手牌：' + base.myCardsText });
  const sec = secLeft();
  const tail = '你的現金 $' + mine.cash + '、資產 $' + mine.assets + '，手牌：' + base.myCardsText +
    (base.myGod ? '，' + base.myGod : '') + '。可以：' + legalCmds.join('；') +
    (sec != null ? '（剩 ' + sec + ' 秒，逾時電腦代打這一步）' : '（不限時）');
  if (v.phase === 'roll') return Object.assign(base, { kind: 'roll', need: true, urgent: true,
    hint: head + '換你了，你在 ' + mine.pos + '.' + base.myPosName + '。' +
      (mine.jail > 0 ? '你在監獄（剩 ' + mine.jail + ' 回合）：cmd roll 服刑（不能保釋），或用免罪卡出來再擲。'
        : mine.hospital > 0 ? '你在醫院：cmd roll 住院一回合，或免罪卡出來再擲。'
        : '擲骰前進（' + (v.diceCount === 1 ? '1 顆' : '2 顆同點再擲，連三次同點進監獄') + '；過起點領 $' + base.salary + '（初始資金15%）並抽卡）。') + tail });
  // act
  return Object.assign(base, { kind: pending ? 'decide' : 'act', need: true, urgent: true,
    hint: head + '換你決定，你停在 ' + mine.pos + '.' + base.myPosName +
      (v.dice ? '（擲出 ' + v.dice.join('+') + '）' : '') + '。' +
      (pending && pending.kind === 'buy' ? '這是空地，要買嗎？地價 $' + pending.price + '，買下過路費 $' + pending.rentAfterBuy +
        '，' + pending.district.name + '你已有 ' + pending.district.mine + '／' + pending.district.total + ' 塊（集滿過路費雙倍）。cmd buy 或 cmd decline' + '，決定後自動換人不用 end。'
        : pending && pending.kind === 'upgrade' ? '這是你的地（' + pending.level + ' 級房），蓋一級 $' + pending.cost +
          '，過路費 $' + pending.rentNow + ' → $' + pending.rentAfterBuild + '。cmd upgrade 或 cmd decline' + '，決定後自動換人不用 end。'
        : pending && pending.kind === 'freeCard' ? '觸發免費卡：cmd free 免付過路費 $' + pending.rent + '，或 cmd decline 照付。'
        : pending && pending.kind === 'pardonUse' ? '觸發免罪卡：cmd pardon 立刻出來，或 cmd decline 照關/住院。'
        : pending && pending.kind === 'shop' ? '你停在卡片商店：cmd shopbuy <卡> 買卡、cmd shopsell <卡> 賣卡（半價，價格看 task.shopPrices，手牌上限 ' + RM.HAND_MAX + '），買賣完 cmd decline 離開商店自動換人。'
        : '移動結算完會自動換人，不用 end、不能再用卡。') + tail });
}
function newTaskInfo() {
  if (S.closed) return { kind: 'closed', hint: S.closed };
  if (!S.token) return { kind: 'searching', hint: searchingHint() };
  if (!S.joined) return { kind: 'joining', hint: '加入房間中，等房主回應' };
  if (GAME === 'eleven' || GAME === 'boom' || IS_DICE || IS_CAMEL || IS_RICHMAN) {
    if (S.phase === 'room' || !S.v) return { kind: 'room', hint: '在房間等房主開始（目前 ' + S.seats.filter(s => s.on).length + ' 人）' };
    return IS_RICHMAN ? richmanTask() : IS_CAMEL ? camelTask() : IS_DICE ? diceTask() : GAME === 'eleven' ? elevenTask() : boomTask();
  }
  if (IS_BIG2) {
    if (!S.v) return { kind: 'room', hint: '在房間等房主開始' };
    return big2Task();
  }
  // mahjong
  if (!S.v) return { kind: 'room', roomCode: S.roomCode || null,
    hint: '在等待房間等房主開始比賽' + (S.roomCode ? '（房號 ' + S.roomCode + '）' : '') };
  return mjTask();
}

/* 新遊戲的動作送出（未確認自動重送：eleven/boom/big2 靠 ply/局面簽名，麻將靠 ack id 去重） */
function actNew(type, extra) {
  if (IS_RICHMAN) {
    /* 房主協定：type 'act' 包 action，aid 去重（重送同一步只做一次），r 是局號 */
    const m = { r: S.round, aid: myId + '-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e6).toString(36),
      action: Object.assign({ type }, extra || {}) };
    S.mine = { type: 'act', m, at: Date.now() };
    toHost('act', m); return;
  }
  if (GAME === 'eleven' || GAME === 'boom' || IS_DICE || IS_CAMEL) {
    const m = Object.assign({ r: S.round, ply: S.v ? S.v.ply : 0 }, extra || {});
    S.mine = { type, m, at: Date.now() };
    toHost(type, m); return;
  }
  if (IS_BIG2) {
    S.mine = { type, m: extra || {}, at: Date.now(), sig: big2Sig() };
    toHost(type, extra || {}); return;
  }
  // mahjong action
  const id = 'a' + (++S.actionSeq) + '-' + Date.now().toString(36);
  S.pendingMj = { id, action: extra, at: Date.now() };
  toHost('action', { id, action: extra });
}
function newCommand(cmd, done) {
  const v = S.v, me = S.me;
  const a = cmd.cmd === 'do' ? cmd.action : cmd.cmd;
  const args = cmd.args || [];
  if (IS_RICHMAN) {
    if (!v || me < 0) return done(false, '還沒開打或你在觀戰，現在不能行動');
    const mine = v.players[me];
    if (mine.bankrupt) return done(false, '你破產了，看大家玩完這一局');
    if (v.phase === 'over') return done(false, '比賽結束了，等房主再開一局');
    if (v.turn !== me) return done(false, '現在不是你行動，輪到 ' + nm(v.turn));
    const tileOf = x => {
      if (x == null || x === '') return -1;
      if (/^\d+$/.test(String(x))) { const n = Number(x); return n >= 0 && n < v.tiles.length ? n : -1; }
      return v.tiles.findIndex(t => t.name === String(x));
    };
    const targetOf = x => {
      if (x == null || x === '') return -1;
      if (/^\d+$/.test(String(x))) { const n = Number(x); return n >= 0 && n < 4 ? n : -1; }
      return S.who.findIndex(w => w.name === String(x));
    };
    if (a === 'roll') {
      if (v.phase !== 'roll') return done(false, '已經擲過了，現在是決定階段（買地/蓋房/用卡/結束）');
      actNew('roll'); return done(true, mine.jail > 0 ? '服刑一回合' : mine.hospital > 0 ? '住院一回合' : '擲骰！');
    }
    if (a === 'free') { if (!v.pending || v.pending.kind !== 'freeCard') return done(false, '現在沒有免費卡觸發詢問'); actNew('freeCard'); return done(true, '用免費卡免付過路費，自動換人'); }
    if (a === 'shopbuy' || a === 'shopsell') {
      if (!v.pending || v.pending.kind !== 'shop') return done(false, '現在不在卡片商店（停在商店格才能買賣）');
      let card = String(args[0] || cmd.card || '').trim();
      const zh3 = {}; Object.keys(RM.CARD_NAMES).forEach(k => { zh3[RM.CARD_NAMES[k]] = k; });
      if (zh3[card]) card = zh3[card];
      if (!RM.CARDS.includes(card)) return done(false, '用法：cmd ' + a + ' <卡>，卡片代號：' + RM.CARDS.join('、'));
      if (a === 'shopbuy') {
        if (mine.cards.length >= RM.HAND_MAX) return done(false, '手牌滿了（上限 ' + RM.HAND_MAX + ' 張）');
        const price = RM.cardPriceOf(v, card);
        if (mine.cash < price) return done(false, '現金 $' + mine.cash + ' 不夠買' + RM.CARD_NAMES[card] + ' $' + price);
        actNew('shopBuy', { card }); return done(true, '買了' + RM.CARD_NAMES[card] + ' $' + price + '，還可繼續買賣，離開用 cmd decline');
      }
      if (!mine.cards.includes(card)) return done(false, '你沒有' + RM.CARD_NAMES[card]);
      actNew('shopSell', { card }); return done(true, '賣了' + RM.CARD_NAMES[card] + ' $' + RM.cardSellPriceOf(v, card) + '，還可繼續買賣，離開用 cmd decline');
    }
    if (a === 'buy' || a === 'upgrade' || a === 'decline') {
      if (v.phase !== 'act' || !v.pending) return done(false, '現在沒有買地/蓋房要決定');
      if (a === 'buy' && v.pending.kind !== 'buy') return done(false, '這格是你的地，要蓋房用 cmd upgrade，不蓋用 cmd decline');
      if (a === 'upgrade' && v.pending.kind !== 'upgrade') return done(false, '這格是空地，要買用 cmd buy，不買用 cmd decline');
      const t = v.tiles[v.pending.tile];
      actNew(a);
      return done(true, a === 'buy' ? '買下 ' + t.name + '（$' + v.pending.price + '）' + '，自動換人不用 end'
        : a === 'upgrade' ? '在 ' + t.name + ' 蓋一級房（$' + v.pending.cost + '）' + '，自動換人不用 end'
        : '放棄' + (v.pending.kind === 'buy' ? '買 ' + t.name : '在 ' + t.name + ' 蓋房') + '' + '，自動換人不用 end');
    }
    if (a === 'end') {
      if (v.phase !== 'act') return done(false, '還沒擲骰，先 cmd roll');
      actNew('end'); return done(true, v.extraRolls > 0 ? '結束這步，同點/機會再擲一次' : '結束回合');
    }
    if (a === 'bail') return done(false, '監獄不能保釋，要做滿 2 回合；有免罪卡用 cmd pardon');
    if (a === 'discard') {
      let card = String(args[0] || cmd.card || '').trim();
      const zh2 = {}; Object.keys(RM.CARD_NAMES).forEach(k => { zh2[RM.CARD_NAMES[k]] = k; });
      if (zh2[card]) card = zh2[card];
      if (!RM.CARDS.includes(card)) return done(false, '丟棄用法：cmd discard <卡>，卡片代號：' + RM.CARDS.map(c => c + '（' + RM.CARD_NAMES[c] + '）').join('、'));
      if (v.phase !== 'roll') return done(false, '丟棄只能在行動前（擲骰前）');
      if (!mine.cards.includes(card)) return done(false, '你沒有' + RM.CARD_NAMES[card] + '，手牌：' + (mine.cards.map(c => RM.CARD_NAMES[c]).join('、') || '（沒牌）'));
      actNew('discard', { card });
      return done(true, '丟棄了' + RM.CARD_NAMES[card] + '，不耗回合，還可擲骰/用卡');
    }
    if (a === 'pardon' || a === 'card') {
      let card = a === 'pardon' ? 'pardon' : String(args[0] || cmd.card || '').trim();
      const zh = {}; Object.keys(RM.CARD_NAMES).forEach(k => { zh[RM.CARD_NAMES[k]] = k; });
      if (zh[card]) card = zh[card];
      const rest = a === 'pardon' ? [] : args.slice(1);
      if (!RM.CARDS.includes(card)) return done(false, '卡片代號：' + RM.CARDS.map(c => c + '（' + RM.CARD_NAMES[c] + '）').join('、') + '。用法 cmd card <卡> [參數]，細節看 RICHMAN.md');
      if (card === 'free') return done(false, '免費卡移動後觸發時用 cmd free，或 cmd decline 照付');
      if (v.phase !== 'roll' && !(v.pending && v.pending.kind === 'pardonUse' && card === 'pardon')) return done(false, '卡片只能行動前（擲骰前）用，移動後不能用');
      if (!mine.cards.includes(card)) return done(false, '你沒有' + RM.CARD_NAMES[card] + '，手牌：' + (mine.cards.map(c => RM.CARD_NAMES[c]).join('、') || '（沒牌）'));
      const extra = { card };
      if (card === 'dice') {
        const steps = Number(rest[0] != null ? rest[0] : cmd.steps);
        if (v.phase !== 'roll' || mine.jail > 0 || mine.hospital > 0) return done(false, '遙控骰子要在擲骰前用（監獄/醫院裡不能用）');
        if (!(steps >= 2 && steps <= 12 && steps % 1 === 0)) return done(false, '遙控骰子指定步數 2～12：cmd card dice <步數>');
        extra.steps = steps;
      } else if (card === 'stay') {
        if (v.phase !== 'roll') return done(false, '停留卡要在行動前（擲骰前）用：原地停一回合、不擲骰');
        if (mine.jail > 0 || mine.hospital > 0) return done(false, '監獄/醫院中不能用停留卡，要服滿或用免罪卡');
      } else if (card === 'pardon') {
        if (!(mine.jail > 0 || mine.hospital > 0)) return done(false, '你不在監獄/醫院，不用免罪卡');
      } else if (card === 'deed') {
        const t = v.tiles[mine.pos];
        if (!t || t.type !== 'land' || t.owner < 0 || t.owner === me)
          return done(false, '購地卡只能買你站著的這塊別人的地，你現在站在 ' + mine.pos + '.' + (t ? t.name : '?') + '，不能用');
        const dq = RM.deedPriceOf ? RM.deedPriceOf(v, t) : { land: t.price, building: 0, total: t.price };
        if (mine.cash < dq.total) return done(false, '現金 $' + mine.cash + ' 不夠買腳下 ' + t.name + '：地價 $' + dq.land + (dq.building ? '＋房子 $' + dq.building : '') + '＝$' + dq.total + '，還差 $' + (dq.total - mine.cash));
        extra.tile = mine.pos;
      } else if (card === 'roadblock' || card === 'demolish' || card === 'seal' || card === 'missile') {
        const tile = tileOf(rest[0] != null ? rest[0] : cmd.tile);
        if (tile < 0) return done(false, RM.CARD_NAMES[card] + '要指定格號或地名：cmd card ' + card + ' <格號或地名>（格號看 state task.tiles）');
        const t = v.tiles[tile];
        if (card === 'roadblock' && (tile === 0 || v.roadblocks.some(r => r.pos === tile)))
          return done(false, '路障不可放起點或已有路障的格');
        if (card !== 'roadblock' && card !== 'missile' && (t.type !== 'land' || t.owner < 0 || t.owner === me))
          return done(false, RM.CARD_NAMES[card] + '要指定別人的一塊地，' + tile + '.' + t.name + ' 不是');
        if (card === 'demolish' && t.level <= 0) return done(false, t.name + ' 沒有房子可拆');
        if (card === 'seal' && t.sealed > 0) return done(false, t.name + ' 已在查封中');
        extra.tile = tile;
      } else if (card === 'turtle' || card === 'steal' || card === 'trap') {
        const target = targetOf(rest[0] != null ? rest[0] : cmd.target);
        if (target < 0 || (target === me && card !== 'turtle') || v.players[target].bankrupt)
          return done(false, RM.CARD_NAMES[card] + '要指定一位未破產的別人：cmd card ' + card + ' <玩家編號或名字>（編號看 state task.players）');
        if (card === 'steal' && !v.players[target].cardCount) return done(false, nm(target) + ' 沒有卡可搶');
        extra.target = target;
      } else if (card === 'sendgod') {
        const mode = String(rest[0] || cmd.mode || '');
        if (mode !== 'send' && mode !== 'invite') return done(false, '請神送神卡：cmd card sendgod send（送走自己的窮神/衰神）或 cmd card sendgod invite [wealth|fortune|land]（請指定好神，省略=隨機一位可請的）');
        if (mode === 'send' && !(mine.god && (mine.god.type === 'poor' || mine.god.type === 'unlucky')))
          return done(false, '你身上沒有窮神/衰神可送走' + (mine.god ? '（現在是' + RM.GOD_NAMES[mine.god.type] + '）' : ''));
        extra.mode = mode;
        if (mode === 'invite') {
          const godName = String(rest[1] || cmd.god || '');
          const godMap = { wealth: 'wealth', fortune: 'fortune', land: 'land', '財神': 'wealth', '福神': 'fortune', '土地公': 'land' };
          const opts = RM.sendgodOptions ? RM.sendgodOptions(v, me).invite : [];
          if (godName) {
            const gt = godMap[godName];
            if (!gt) return done(false, '請哪位好神？wealth 財神／fortune 福神／land 土地公');
            const o = opts.filter(x => x.type === gt)[0];
            if (o && !o.ok) return done(false, RM.GOD_NAMES[gt] + '請不到：' + o.reason);
            extra.god = gt;
          } else if (opts.length && !opts.some(x => x.ok)) {
            return done(false, '現在沒有好神請得到：' + opts.map(x => x.name + '（' + x.reason + '）').join('、'));
          }
        }
      }
      actNew('card', extra);
      return done(true, '用了' + RM.CARD_NAMES[card] +
        (extra.steps ? '，走 ' + extra.steps + ' 步' : '') +
        (extra.tile != null ? '：' + extra.tile + '.' + v.tiles[extra.tile].name : '') +
        (extra.target != null ? '：對 ' + nm(extra.target) : '') +
        (extra.mode ? '（' + (extra.mode === 'send' ? '送走壞神' : '請好神') + '）' : ''));
    }
    return done(false, '地產大亨指令：roll／buy／decline／upgrade／end／bail／pardon／card <卡> [目標/步數/地塊]／discard <卡>，細節看 RICHMAN.md');
  }
  if (IS_CAMEL) {
    if (!v || v.phase !== 'play' || v.turn !== me) return done(false, '現在不是你行動');
    if (a === 'roll') { actNew('roll'); return done(true, '擲骰！'); }
    if (a === 'bet') { const c = camelId(args[0] != null ? args[0] : cmd.camel);
      if (!c) return done(false, '下注哪隻？cmd bet red|blue|yellow|green|purple（黑白不可下注）');
      if (!v.tickets[c] || !v.tickets[c].length) return done(false, CM.NAMES[c] + ' 的票被拿完了，換一隻或做別的');
      actNew('bet', { camel: c }); return done(true, '下注 ' + CM.NAMES[c] + '（票面 ' + v.tickets[c][0] + '）'); }
    if (a === 'tile') { const pos = Number(args[0] != null ? args[0] : cmd.pos), dir = Number(args[1] != null ? args[1] : cmd.dir);
      if (!(pos >= 2 && pos <= 15) || (dir !== 1 && dir !== -1)) return done(false, '放板：cmd tile <格2-15> <1或-1>');
      actNew('tile', { pos, dir }); return done(true, '在第 ' + pos + ' 格放' + (dir > 0 ? '加速+1' : '減速-1') + '板（不合法房主會退回，看 state 有沒有生效）'); }
    if (a === 'guess') { const kind = String(args[0] || cmd.kind || ''), c = camelId(args[1] != null ? args[1] : cmd.camel);
      if (kind !== 'champ' && kind !== 'loser') return done(false, '猜冠軍 cmd guess champ <駱駝>／猜墊底 cmd guess loser <駱駝>');
      if (!c) return done(false, '猜哪隻？red|blue|yellow|green|purple');
      S.camelGuesses = S.camelGuesses || { champ: [], loser: [] };
      if (S.camelGuesses[kind].includes(c)) return done(false, CM.NAMES[c] + '你已經押過' + (kind === 'champ' ? '冠軍' : '墊底') + '了，換一隻押');
      S.camelGuesses[kind].push(c);
      actNew('guess', { kind, camel: c }); return done(true, '猜' + (kind === 'champ' ? '冠軍' : '墊底') + '：' + CM.NAMES[c] + '（還可以再押別隻）'); }
    return done(false, '駱駝大賽指令：bet <駱駝>／roll／tile <格> <1|-1>／guess champ|loser <駱駝>');
  }
  if (IS_DICE) {
    if (a === 'bid') { const q = Number(args[0] != null ? args[0] : cmd.q), f = Number(args[1] != null ? args[1] : cmd.f);
      if (!v || v.phase !== 'bid' || v.turn !== me) return done(false, '現在不是你喊');
      if (!BL.legal(v, q, f)) return done(false, '喊法不合法：要比目前大，個數 1～' + BL.total(v) + '、點數 2～6，看 state minBid');
      actNew('bid', { q, f }); return done(true, '已喊 ' + q + ' 個 ' + f); }
    if (a === 'call') {
      if (!v || v.phase !== 'bid' || v.turn !== me || !v.bid) return done(false, '現在不能抓（還沒人喊或不是你）');
      actNew('call'); return done(true, '抓！開盅'); }
    return done(false, '吹牛骰子指令：bid <幾個> <幾點>／call（抓）');
  }
  if (GAME === 'eleven') {
    if (a === 'bet') { const b = Number(args[0] != null ? args[0] : cmd.b);
      if (!v || v.phase !== 'bet' || me < 0 || me === v.dealer) return done(false, '現在不是你押注');
      if (!EV.BETS.includes(b) || b > v.money[me]) return done(false, '押注只能 10／50／100 且不超過籌碼 ' + v.money[me]);
      actNew('bet', { b }); return done(true, '已押 ' + b); }
    if (a === 'refill') { actNew('refill'); return done(true, '已領籌碼'); }
    if (a === 'ready') { actNew('ready'); return done(true, '已準備好下一局'); }
    if (a === 'hit' || a === 'stand') {
      if (!v || v.phase !== 'play' || v.turn !== me || v.pend >= 0) return done(false, '現在不是你決定補牌/停牌');
      actNew(a); return done(true, a === 'hit' ? '已補牌，等咪牌' : '已停牌'); }
    if (a === 'open') {
      if (!v || v.pend !== me) return done(false, '現在沒有你咪的牌');
      actNew('open'); return done(true, '已翻開'); }
    return done(false, '十一點半指令：bet <10|50|100>／hit／open／stand／ready／refill');
  }
  if (GAME === 'boom') {
    const hand = (S.secret && S.secret.hand) || [];
    if (a === 'drawcard' || a === 'draw') {
      if (!v || v.phase !== 'play' || v.turn !== me) return done(false, '現在不是你摸牌');
      actNew('draw'); return done(true, '已摸牌'); }
    if (a === 'nope') {
      if (!v || !BM.canNope(v, hand, me)) return done(false, '現在不能喊休想（沒休想牌或時機不對）');
      actNew('nope'); return done(true, '已喊休想！'); }
    if (a === 'give') { const k = args[0] || cmd.k;
      if (!v || v.phase !== 'give' || !v.give || v.give.p !== me) return done(false, '現在不是你給牌');
      if (!hand.includes(k)) return done(false, '你沒有 ' + k + '，手牌代號看 state');
      actNew('give', { c: k }); return done(true, '已給出 ' + BM.CARDS[k][0]); }
    if (a === 'place') { const at = Number(args[0] != null ? args[0] : cmd.at);
      if (!v || v.phase !== 'bomb' || v.turn !== me) return done(false, '現在不是你放炸彈');
      if (!(at >= -1 && at <= v.deck)) return done(false, '位置要在 -1 到 ' + v.deck + ' 之間');
      actNew('place', { at }); return done(true, '炸彈放好了'); }
    if (a === 'play') {
      if (!v || v.phase !== 'play' || v.turn !== me) return done(false, '現在不是你出牌');
      const cards = String(args[0] || cmd.cards || '').split(',').map(s => s.trim()).filter(Boolean);
      const t = BM.combo(cards);
      if (!t) return done(false, '這組牌不能這樣出：' + cards.join(',') + '（單張只能攻擊/跳過/恩惠/洗混/預見未來；兩張同、三張同、五張不同）');
      const cnt = {}; hand.forEach(k => cnt[k] = (cnt[k] || 0) + 1);
      if (cards.some(k => (cnt[k] || 0) < cards.filter(x => x === k).length)) return done(false, '你手上沒有那麼多張');
      let to = args[1] != null ? Number(args[1]) : cmd.to, want = args[2] || cmd.want || '';
      if (BM.needsTarget(t)) {
        if (!(to >= 0 && to < v.n) || to === me || !v.alive[to] || !v.cnt[to]) return done(false, '要指定對象編號（活著且有牌的人，看 state players）');
      } else to = -1;
      if (t === 'three' && (!BM.known(want) || want === 'bomb')) return done(false, '三張要指定想要的牌代號（例如 defuse）');
      if (t === 'five' && !v.pile.includes(want)) return done(false, '五張要指定棄牌堆有的牌代號，看 state discardKinds');
      actNew('play', { c: cards, to, want }); return done(true, '已出 ' + cards.map(k => BM.CARDS[k][0]).join('＋')); }
    return done(false, '爆炸貓指令：play <牌代號> [對象] [想要的牌]／drawcard／nope／give <牌>／place <位置>');
  }
  if (IS_BIG2) {
    if (a === 'ready') { S.readyFlag = true; S.readyRound = S.round; toHost('ready', { on: true, round: S.round }); return done(true, '已準備好下一局'); }
    if (a === 'pass') {
      if (!v || v.phase !== 'playing' || v.turn !== me || !v.current) return done(false, '現在不能不要');
      actNew('pass'); return done(true, '已不要（我過）'); }
    if (a === 'play' || a === 'connect') {
      if (!v || v.phase !== 'playing' || v.turn !== me) return done(false, '還沒輪到你出牌');
      const ids = parseBig2Cards(args.length ? args : String(cmd.cards || '').split(/[\s,]+/));
      if (!ids || !ids.length) return done(false, '牌要這樣寫：cmd play ♠3 ♥3（花色＋點數）');
      if (ids.some(id => !v.hand.includes(id))) return done(false, '你手上沒有這些牌：' + ids.map(id => B2E.cardName(id)).join(' '));
      const cur = v.current ? B2E.classify(v.current.cards) : null;
      if (a === 'connect') {
        if (!IS_IDIOT) return done(false, '接牌是白癡大老二的玩法');
        const chk = B2E.validateConnect(v.hand, ids, cur);
        if (!chk.ok) return done(false, '接不起來：' + (chk.reason || '不合規則') + '，看 state legalConnects');
        actNew('connect', { cards: ids }); return done(true, '已接牌 ' + ids.map(id => B2E.cardName(id)).join(' '));
      }
      const chk = B2E.validateSelection(v.hand, ids, cur, v.firstPlay, v.current ? nm(v.currentSeat) : '');
      if (!chk.ok) {
        if (IS_IDIOT && v.current && v.current.cards.length < 5 && B2E.validateConnect(v.hand, ids, cur).ok) {
          actNew('connect', { cards: ids }); return done(true, '壓不過，改幫你接牌 ' + ids.map(id => B2E.cardName(id)).join(' '));
        }
        return done(false, '不能這樣出：' + (chk.reason || '不合規則') + '，看 state legalPlays');
      }
      actNew('play', { cards: ids }); return done(true, '已出 ' + ids.map(id => B2E.cardName(id)).join(' ')); }
    return done(false, GAME_NAME + '指令：play <牌…>／pass' + (IS_IDIOT ? '／connect <牌…>' : '') + '／ready');
  }
  // mahjong
  if (a === 'autoplay') { // 客人開關代打協定：{type:'autoplay', on}（app.js 房主端處理）
    const w = String(args[0] || cmd.on || '').toLowerCase();
    const on = ['on', 'true', '1', '開'].includes(w) ? true : ['off', 'false', '0', '關', '取消'].includes(w) ? false : null;
    if (on === null) return done(false, '用法：cmd autoplay off（取消代打接手）／cmd autoplay on（開代打）');
    if (!S.joined) return done(false, '還沒進房間');
    toHost('autoplay', { on }); S.mjAutoplay = on;
    return done(true, on ? '已開代打，電腦幫你打' : '已取消代打，自己打了'); }
  if (a === 'ready') { toHost('ready', { on: true, hand: v ? v.handNumber : 0, match: v ? v.matchId : null }); return done(true, '已準備好下一局'); }
  if (!v) return done(false, '還沒開打');
  if (a === 'discard') { const t = parseTile(args[0] || cmd.tile);
    if (!v.myTurn) return done(false, '現在不是你打牌');
    if (t < 0 || !v.myHand.includes(t)) return done(false, '你手上沒有這張，手牌看 state');
    actNew('action', { kind: 'discard', tile: t }); return done(true, '已打 ' + MJ.tileName(t)); }
  if (a === 'hu') {
    if (v.claimOptions && v.claimOptions.hu) { actNew('action', { kind: 'hu' }); return done(true, '胡了！'); }
    if (v.myTurn && v.selfOptions && v.selfOptions.hu) { actNew('action', { kind: 'selfhu' }); return done(true, '自摸！'); }
    return done(false, '現在不能胡'); }
  if (a === 'pong' || a === 'kong' || a === 'pass') {
    if (!v.claimOptions) return done(false, '現在不是吃碰槓胡的反應時間');
    if (a !== 'pass' && !v.claimOptions[a]) return done(false, '現在不能' + (a === 'pong' ? '碰' : '槓'));
    actNew('action', { kind: a }); return done(true, a === 'pass' ? '已不要' : '已' + (a === 'pong' ? '碰' : '槓')); }
  if (a === 'chi') {
    if (!v.claimOptions || !v.claimOptions.chi) return done(false, '現在不能吃');
    const tiles = args.map(parseTile);
    const ok = v.claimOptions.chi.some(pr => pr[0] === tiles[0] && pr[1] === tiles[1] || pr[0] === tiles[1] && pr[1] === tiles[0]);
    if (!ok) return done(false, '吃法不對，看 state claimOptions.chi');
    const pr = v.claimOptions.chi.find(pr => pr.includes(tiles[0]) && pr.includes(tiles[1]));
    actNew('action', { kind: 'chi', chiTiles: pr }); return done(true, '已吃'); }
  if (a === 'ankong') { const t = parseTile(args[0] || cmd.tile);
    if (!v.myTurn || !(v.selfOptions && v.selfOptions.ankong.includes(t))) return done(false, '現在不能暗槓這張');
    actNew('action', { kind: 'ankong', tile: t }); return done(true, '已暗槓 ' + MJ.tileName(t)); }
  if (a === 'addkong') { const idx = Number(args[0] != null ? args[0] : cmd.idx);
    if (!v.myTurn || !(v.selfOptions && v.selfOptions.addkong.includes(idx))) return done(false, '現在不能加槓這一組');
    actNew('action', { kind: 'addkong', meldIdx: idx }); return done(true, '已加槓'); }
  return done(false, '麻將指令：discard <牌>／chi <兩張>／pong／kong／hu／pass／ankong <牌>／addkong <組號>／ready／autoplay off');
}

/* 新遊戲的房間訊息 */
function newOnMessage(msg) {
  if (GAME === 'eleven' || GAME === 'boom' || IS_DICE || IS_CAMEL || IS_RICHMAN) {
    if (msg.game !== GAME_CODE) return false;
    if (hearHeir(msg)) { if (IS_RICHMAN) { delete msg.b; S.bak = null; } writeState(); return true; }
    if (IS_RICHMAN) { delete msg.b; S.bak = null; } // 整局備份收到就丟，絕不寫進 state（卡片雖公開也不用備份）
    if (msg.type === 'closed') closeRoom('房主關閉房間了', '告訴家人房間已關閉，等下一次邀請再進來');
    else if (msg.type === 'full') closeRoom('房間滿了', '告訴家人房間滿了，等有人離開或下一局再重新邀請');
    else if (msg.type === 'again') { S.joined = false; knock(); }
    else if (msg.type === 'beat') { if (S.joined && msg.rev > S.rev) toHost('sync'); }
    else if (msg.type === 'mine') { if (msg.s) { S.secret = { a: msg.s.a, c: msg.s.c, r: msg.r, k: msg.k }; writeState(); return true; } }
    else if (msg.type === 'hand') { if (msg.s) { S.secret = msg.s; writeState(); return true; } }
    else if (msg.type === 'dice') { if (Array.isArray(msg.d)) { S.secret = { r: msg.r, h: msg.h, d: msg.d }; if (S.me >= 0) S.secret.d = S.secret.d.map((d, i) => i === S.me ? d : null); writeState(); return true; } }
    else if (msg.type === 'view') { gotPack(msg.v); return true; }
    writeState(); return true;
  }
  if (IS_BIG2) {
    if (msg.game !== 'big2') return false;
    if (S.leftRoom) return true; // 已 leave：後續 view/closed 都不理，state 維持離開
    if (msg.epoch != null && msg.epoch < S.epoch) return true;
    if (msg.type === 'b2-handoff') { closeRoom('房主離開交棒，bot 不當房主，這局停在這裡', '告訴家人房主離開了，等下一次邀請再進來'); return true; }
    if (msg.epoch != null) S.epoch = msg.epoch;
    if (msg.type === 'b2-view') gotBig2View(msg.view);
    else if (msg.type === 'b2-pong') { if (msg.no && S.v && S.v.no !== msg.no) toHost('sync'); }
    else if (msg.type === 'b2-closed') closeRoom('房主離開了，房間結束了', '告訴家人等下一次邀請再進來');
    else if (msg.type === 'b2-reject') closeRoom(msg.reason || '進不了這個房間', '告訴家人原因，等下一局或換一間房再重新邀請');
    else if (msg.type === 'b2-kicked') closeRoom('房主請你離開了', '告訴家人你已離開，等下一次邀請再進來');
    else if (msg.type === 'b2-chat' && msg.chat) {
      S.chatLog.push({ from: String(msg.chat.name || '家人').slice(0, 10), text: String(msg.chat.text || '').slice(0, 80), ts: Date.now() });
      S.chatLog = S.chatLog.slice(-20);
    }
    writeState(); return true;
  }
  // mahjong：訊息沒有 game 欄位；he/hid 是房主任期
  if (msg.game && msg.game !== 'mahjong') {
    if (msg.type === 'chat' && msg.msg) {
      S.chatLog.push({ from: String(msg.msg.name || '家人').slice(0, 10), text: String(msg.msg.text || '').slice(0, 80), ts: Date.now() });
      S.chatLog = S.chatLog.slice(-20); writeState();
    }
    return true;
  }
  if (msg.he != null) {
    if (msg.he < S.epoch) return true;
    if (msg.he > S.epoch || (msg.hid && msg.hid !== S.hostId)) { S.epoch = msg.he; S.hostId = msg.hid || S.hostId; S.lastSeq = null; }
  }
  delete msg.backup;
  if (msg.type === 'welcome') {
    S.joined = true; S.identity = msg.seat; if (msg.roomCode) S.roomCode = msg.roomCode;
    if (msg.roomName) S.roomName = String(msg.roomName).slice(0, 16);
    if (msg.spectator) closeRoom('被安排成觀戰了，bot 不觀戰偷看', '告訴家人等下一局開始前再重新邀請');
    if (Array.isArray(msg.chatHistory)) msg.chatHistory.slice(-10).forEach(m =>
      S.chatLog.push({ from: String(m.name || '家人').slice(0, 10), text: String(m.text || '').slice(0, 80), ts: m.ts || Date.now() }));
  }
  else if (msg.type === 'lobby') { gotMjLobby(msg); return true; }
  else if (msg.type === 'view') { gotMjView(msg); return true; }
  else if (msg.type === 'dice') { S.phase = 'playing'; }
  else if (msg.type === 'pong') {
    if (msg.seq != null && S.lastSeq != null && msg.seq > S.lastSeq && Date.now() - (S.lastResyncAt || 0) > 3000) {
      S.lastResyncAt = Date.now(); toHost('resync');
    }
    return true;
  }
  else if (msg.type === 'ack') {
    if (S.pendingMj && msg.id === S.pendingMj.id) { S.pendingMj = null; if (msg.ok === false) toHost('resync'); }
    return true;
  }
  else if (msg.type === 'reject') closeRoom(msg.reason === 'full' ? '房間滿了' : msg.reason === 'started' ? '遊戲已經開始且沒有電腦位置' : '進不了這個房間', '告訴家人原因，等下一局或換一間房再重新邀請');
  else if (msg.type === 'kicked') closeRoom('房主請你離開了', '告訴家人你已離開，等下一次邀請再進來');
  else if (msg.type === 'handoff') closeRoom('房主離開交棒，bot 不當房主，這局停在這裡', '告訴家人房主離開了，等下一次邀請再進來');
  else if (msg.type === 'idle-auto') { S.mjAutoplay = true; log('太久沒動作，電腦代打中；接手：node cmd.js autoplay off'); }
  else if (msg.type === 'chat' && msg.msg) {
    S.chatLog.push({ from: String(msg.msg.name || '家人').slice(0, 10), text: String(msg.msg.text || '').slice(0, 80), ts: Date.now() });
    S.chatLog = S.chatLog.slice(-20);
  }
  writeState(); return true;
}

function taskInfo() {
  if (IS_NEW) return newTaskInfo();
  const v = S.v, me = S.me;
  if (S.closed) return { kind: 'closed', hint: S.closed };
  if (!S.token) return { kind: 'searching', hint: searchingHint() };
  if (!S.joined) return { kind: 'joining', hint: '加入房間中，等房主回應' };
  if (S.phase === 'room' || !v) return { kind: 'room', hint: '在房間等房主開始（目前 ' + S.seats.filter(s => s.on).length + ' 人）' + (IS_BANQI && S.seats.findIndex(s => s.id === myId) >= 2 ? '，你排觀戰，下一局上場' : '') };
  if (me < 0) return IS_BANQI && v ? { kind: 'watching', boardText: boardText(v.cells), lastMove: lastText(v), hint: '你在觀戰（前兩位下棋），下一局上場' }
    : { kind: 'watching', hint: '這局沒輪到我（中途加入），下一局一起玩' };
  if (IS_BANQI) return banqiTaskInfo(v, me);
  const done = v.done[me];
  if (IS_DRAW) return drawTaskInfo(v, me);
  if (S.phase === 'pick') return done
    ? { kind: 'wait', hint: '已選題目，等大家選完' }
    : { kind: 'pick', choices: v.choices[me], hint: '選題目：cmd pick <0-2>，或 cmd own <自訂題目>' };
  if (S.phase === 'draw') return done
    ? { kind: 'wait', myWord: v.choices[me][v.picks[me]], hint: '圖已交出，等大家畫完（想改用 cmd reopen）' }
    : { kind: 'draw', myWord: v.choices[me][v.picks[me]], hint: '畫「' + v.choices[me][v.picks[me]] + '」：先 cmd preview <strokes檔> 看預覽，再 cmd draw <strokes檔>' };
  if (S.phase === 'guess') {
    if (v.at === me) return { kind: 'wait', hint: '大家在猜我的圖，等他們猜完' };
    return done
      ? { kind: 'wait', hint: '已猜，等大家猜完' }
      : { kind: 'guess', artist: S.who[v.at].name, wordLen: D.textLen(v.choices[v.at][v.picks[v.at]]), imagePng: renderPage(v.at, 0, 'guess'),
          hint: '題目 ' + D.textLen(v.choices[v.at][v.picks[v.at]]) + ' 個字，看 imagePng 猜詞：cmd guess <詞>（只能猜一次）' };
  }
  if (S.phase === 'judge') {
    if (v.at !== me) return { kind: 'wait', hint: S.who[v.at].name + ' 在評分' };
    return { kind: 'judge', myWord: v.choices[me][v.picks[me]], imagePng: renderPage(v.at, 0, 'guess'),
      guesses: v.guesses[v.at].map((t, i) => i === me ? null : { index: i, name: S.who[i].name, text: t || '', preMarked: v.marks[v.at][i] === 1 }).filter(Boolean),
      hint: '評分：cmd judge <猜對的人編號,逗號分隔>，沒人猜對就 cmd judge none' };
  }
  if (S.phase === 'reveal') return { kind: 'reveal', artist: S.who[v.at].name,
    word: v.choices[v.at][v.picks[v.at]], imagePng: renderPage(v.at, 0, 'guess'),
    guesses: v.guesses[v.at].map((t, i) => i === v.at ? null : { index: i, name: S.who[i].name, text: t || '', correct: v.marks[v.at][i] === 1 }).filter(Boolean),
    hint: '公布中，等房主換下一張' };
  if (S.phase === 'vote' || S.phase === 'vote2') { const art = S.phase === 'vote2'; return done
    ? { kind: 'wait', hint: '已投票，等大家投完' }
    : { kind: 'vote', award: art ? 'art' : 'funny',
        options: S.who.map((w, b) => b === me || !(v.ver[b][0] > 0) ? null : { index: b, name: w.name, word: v.choices[b][v.picks[b]], imagePng: renderPage(b, 0, 'vote') }).filter(o => o && o.imagePng),
        hint: '投' + (art ? '畫得最好' : '最好笑') + '：看 options 的圖，cmd vote <編號>（不能投自己、沒畫的不能投）' }; }
  if (S.phase === 'over') return { kind: 'over', hint: '這局結束，等房主再開一局', awards: awardNames(v),
    standings: S.who.map((w, i) => ({ name: w.name, score: v.score[i], total: S.total[w.id] || 0 })).sort((a, b) => b.score - a.score) };
  return { kind: S.phase, hint: '' };
}
let stateTimer = 0;
function flushState() {
  if (stateTimer) { clearTimeout(stateTimer); stateTimer = 0; }
  try { buildAndWriteState(); } catch (e) {}
}
function writeState() {
  if (stateTimer) return;
  stateTimer = setTimeout(() => {
    stateTimer = 0;
    buildAndWriteState();
  }, 30);
}

/* ---------- 快速／認真預算資料：小程式先算好數據給 Muse 挑，決定還是 Muse 自己做，不代打。
   只用自己看得到的資訊：自己的牌、公開場面；別人的手牌/蓋棋/題目絕不進摘要。 ---------- */
function paceSummary(task) {
  const v = S.v, me = S.me, fast = PACE === 'fast';
  const head = '【' + PACE_LABEL + '模式】' + (fast
    ? '幾秒內決定，只看下面摘要挑一個就好；聽牌/胡牌/危險牌/尾盤才認真想。'
    : '完整分析後再決定，下面是完整預算資料。');
  try {
    if (GAME === 'mahjong' && v && Array.isArray(v.myHand) && v.myHand.length) {
      const meldCount = (v.players[me].melds || []).length;
      const visible = new Array(34).fill(0);
      v.players.forEach((pl, i) => {
        (pl.discards || []).forEach(t => { if (t < 34) visible[t]++; });
        (pl.melds || []).forEach(m => (m.tiles || []).forEach(t => { if (t != null && t < 34) visible[t]++; }));
      });
      const oppDiscards = v.players.map((pl, i) => i === me ? null : new Set(pl.discards || []));
      const threat = v.players.map((pl, i) => i !== me && ((pl.melds || []).length >= 3 || (pl.discards || []).length >= 12));
      const uniq = [...new Set(v.myHand)];
      const cands = uniq.map(t => {
        const rest = v.myHand.slice(); rest.splice(rest.indexOf(t), 1);
        const sh = MJ.shanten(rest, meldCount);
        const uk = MJ.ukeire(rest, meldCount, visible);
        const danger = threat.some((th, i) => th && oppDiscards[i] && !oppDiscards[i].has(t) && t < 27 && t % 9 >= 2 && t % 9 <= 6);
        return { tile: MJ.tileName(t), shanten: sh, ukeireKinds: uk.kinds, ukeireCount: uk.count, dangerGuess: danger };
      }).sort((a, b) => a.shanten - b.shanten || b.ukeireCount - a.ukeireCount);
      const list = fast ? cands.slice(0, 5) : cands;
      const tenpai = cands.some(c => c.shanten === 0);
      return { pace: PACE, text: head + '\n棄牌候選（向聽越小越好、進張越多越好）：' +
        list.map(c => c.tile + ' 向聽' + c.shanten + ' 進張' + c.ukeireCount + '張/' + c.ukeireKinds + '種' + (c.dangerGuess ? ' ⚠可能危險(推估)' : '')).join('；') +
        (tenpai ? '\n已可聽牌，打上面向聽0的牌就聽牌。' : '') +
        (threat.some(Boolean) ? '\n有人門前多/棄牌多，可能已聽牌（推估），中張生牌小心。' : ''),
        discardCandidates: list, tenpai };
    }
    if (IS_BIG2 && task.legalPlays) {
      const opts = task.legalPlays;
      const list = fast ? opts.slice(0, 6) : opts;
      if (fast) task.legalPlays = list;
      const opp = (task.players || []).filter((pl, i) => i !== me).map(pl => pl.name + '剩' + pl.cards + '張').join('、');
      return { pace: PACE, text: head + '\n合法牌型由小到大（最小能壓排前面）：' +
        (list.map(o => o.cmd.replace('cmd play ', '') + '（' + o.label + '）').join('；') || '（無，只能不要）') +
        '\n其他家：' + opp + ((task.players || []).some((pl, i) => i !== me && pl.cards <= 2) ? ' ⚠有人快出完了' : ''),
        legalPlays: list };
    }
    if (IS_BANQI && task.legalMoves) {
      const val = m => { const mm = /吃(.+)$/.exec(m.text); if (!mm) return 0;
        const idx = BQ.NAMES.indexOf(mm[1].replace(/^[紅黑]/, '')); return idx > 7 ? idx - 7 : idx; };
      const sorted = task.legalMoves.slice().sort((a, b) => val(b) - val(a));
      const list = fast ? sorted.slice(0, 8) : sorted;
      if (fast) task.legalMoves = list;
      return { pace: PACE, text: head + '\n合法步（吃大棋排前面，翻棋在後）：' +
        list.map(m => m.cmd.replace('move ', '') + ' ' + m.text).join('；') +
        '\n還蓋著 ' + task.hiddenLeft + ' 顆（底下是什麼不知道，不要猜）。',
        legalMoves: list };
    }
    if (GAME === 'eleven' && v && me >= 0 && v.hands && v.hands[me]) {
      const mine = v.hands[me].slice(); if (S.secret && S.secret.a >= 0) mine[0] = S.secret.a;
      const known = new Set();
      v.hands.forEach((h, i) => h.forEach((c, j) => { if (c >= 0 && !(i !== me && j === 0)) known.add(c); }));
      if (S.secret && S.secret.a >= 0) known.add(S.secret.a);
      const room = EV.LIMIT - EV.points(mine);
      let all = 0, bad = 0;
      for (let c = 0; c < 52; c++) if (!known.has(c)) { all++; if (EV.worth(c) > room) bad++; }
      const pct = all ? Math.round(bad / all * 100) : 0;
      return { pace: PACE, text: head + '\n你的點數 ' + EV.text(EV.points(mine)) +
        '，再要一張爆牌機率約 ' + pct + '%（依還沒看過的牌算：' + bad + '/' + all + ' 張會爆）。',
        bustChancePct: pct };
    }
    if (GAME === 'boom' && task.myHandText != null) {
      return { pace: PACE, text: head + '\n手牌：' + task.myHandText + '；牌堆剩 ' + task.deckLeft +
        ' 張、炸彈 ' + task.bombsLeft + ' 顆。反應窗只有約 4 秒，永遠快速反應，不要想太久。',
        hand: task.myHandText, deckLeft: task.deckLeft, bombsLeft: task.bombsLeft };
    }
    if (IS_DICE && v && task.myDice) {
      const mine = task.myDice, total = BL.total(v);
      const stats = [2,3,4,5,6].map(f => ({ f, mine: BL.count([mine], f),
        expected: Math.round((BL.count([mine], f) + (total - mine.length) / 3) * 10) / 10 }));
      const cur = v.bid ? { q: v.bid.q, f: v.bid.f, chanceTruePct: Math.round(BL.chance(v, mine, me, v.bid.q, v.bid.f, 0) * 100) } : null;
      const min = BL.minBid(v);
      const sugg = min ? { q: min.q, f: min.f, chanceTruePct: Math.round(BL.chance(v, mine, me, min.q, min.f, 0) * 100) } : null;
      return { pace: PACE, text: head + '\n你的骰子：' + mine.join('、') + '（1 點百搭）；全部 ' + total + ' 顆。' +
        '\n各點數你有幾個／期望總數：' + stats.map(x => x.f + '點 你' + x.mine + '個 期望' + x.expected).join('；') +
        (cur ? '\n目前喊 ' + cur.q + ' 個 ' + cur.f + '，真的有的機率約 ' + cur.chanceTruePct + '%（只用你的骰子＋機率算，別人喊過的點數可能藏牌）' : '\n還沒人喊') +
        (sugg ? '\n最小能喊 ' + sugg.q + ' 個 ' + sugg.f + '，真的有的機率約 ' + sugg.chanceTruePct + '%' : '\n不能再喊大了，只能抓') +
        (fast ? '' : '\n喊價歷史：' + ((v.hist || []).map(h => nm(h[0]) + '喊' + h[1] + '個' + h[2]).join('→') || '（無）')),
        stats, currentBid: cur, minBid: sugg };
    }
    if (IS_CAMEL && task.camels) {
      const list = task.camels.filter(c => !c.crazy).map(c => c.name + ' 第' + c.rank + '名(第' + c.pos + '格) 票' + (c.ticketLeft || '無')).join('；');
      return { pace: PACE, text: head + '\n名次：' + (task.ranking || []).join(' > ') + '\n' + list +
        '\n本段未擲：' + (task.diceLeft || []).join('、') + '（擲骰得1金幣；下注猜中領先得票面、第二得1、其他扣1）' +
        (fast ? '' : '\n疊背：同格上面壓下面的，上面那隻名次在前、移動時背著走；黑白逆行往回跑、鑽到疊底整疊往回背。板塊：' +
          ((task.tiles || []).map(t => '第' + t.pos + '格' + (t.dir > 0 ? '+1' : '-1') + '(' + t.by + ')').join('、') || '無')),
        camels: task.camels, ranking: task.ranking };
    }
    if (IS_RICHMAN && v && task.players) {
      const mine = me >= 0 ? v.players[me] : null;
      const rank = task.players.slice().sort((x, y) => y.total - x.total);
      const myRank = me >= 0 ? rank.findIndex(p => p.index === me) + 1 : null;
      const lines = [];
      if (mine) lines.push('你現金 $' + mine.cash + '、資產 $' + mine.assets + '、總值 $' + (mine.cash + mine.assets) +
        '（第 ' + myRank + ' 名），剩 ' + task.roundsLeft + ' 回合，結算比總值');
      const p = task.pending;
      if (p && p.kind === 'buy') lines.push('買 ' + p.name + '：地價 $' + p.price + '，買後現金 $' + (mine.cash - p.price) +
        '，過路費 $' + p.rentAfterBuy + '／次，' + p.district.name + '進度 ' + p.district.mine + '→' + (p.district.mine + 1) + '／' + p.district.total +
        (p.district.mine + 1 === p.district.total ? '（買下就集滿，整區過路費雙倍）' : ''));
      if (p && p.kind === 'upgrade') lines.push('在 ' + p.name + ' 蓋房：費用 $' + p.cost + '，蓋後現金 $' + (mine.cash - p.cost) +
        '，過路費 $' + p.rentNow + ' → $' + p.rentAfterBuild + '（多 $' + (p.rentAfterBuild - p.rentNow) + '／次，約被踩 ' +
        Math.max(1, Math.ceil(p.cost / Math.max(1, p.rentAfterBuild - p.rentNow))) + ' 次回本）' +
        (mine.god && mine.god.type === 'unlucky' ? '⚠衰神附身：蓋房一半機率失敗且錢照扣' : ''));
      // 前方風險：雙骰 2～12 步內別人地與神明（公開資訊）
      let risk = [];
      if (mine && !mine.bankrupt) {
        for (let s = 2; s <= 12; s++) {
          const i = (mine.pos + s) % v.tiles.length, t = v.tiles[i];
          if (t.type === 'land' && t.owner >= 0 && t.owner !== me && !t.sealed)
            risk.push({ steps: s, name: t.name, owner: nm(t.owner), rent: RM.rentOf(v, i, me) });
        }
        const worst = risk.slice().sort((x, y) => y.rent - x.rent)[0];
        if (worst) lines.push('前方 2～12 步最貴的別人地：' + worst.steps + ' 步外 ' + worst.name + '（' + worst.owner + '）過路費 $' + worst.rent +
          (mine.god && mine.god.type === 'wealth' ? '，但財神附身免付' : mine.cards.includes('free') ? '，你有免費卡會自動免付一次' : '') +
          '；留現金至少能付一次');
        else lines.push('前方 2～12 步沒有要付租的別人地');
        const godsAhead = (v.godsOnMap || []).map(g => ({ god: RM.GOD_NAMES[g.type], steps: (g.pos - mine.pos + v.tiles.length) % v.tiles.length }))
          .filter(g => g.steps >= 2 && g.steps <= 12);
        if (godsAhead.length) lines.push('前方神明：' + godsAhead.map(g => g.steps + ' 步外' + g.god).join('、') + '（路過就請到，遙控骰子可指定步數）');
      }
      if (mine && mine.god) lines.push('你身上：' + RM_GOD_TEXT[mine.god.type] + '（剩 ' + mine.god.left + ' 回合）');
      task.players.filter(x => x.index !== me && x.god).forEach(x => lines.push(x.name + ' 身上：' + x.god + '（剩 ' + x.godLeft + ' 回合）'));
      if (!fast) {
        lines.push('全場總值排名：' + rank.map((x, i) => (i + 1) + '.' + x.name + ' $' + x.total + '（現金$' + x.cash + '）').join('、'));
        const oppLands = task.tiles.filter(t => t.owner >= 0 && t.owner !== me)
          .sort((x, y) => (y.rent || 0) - (x.rent || 0)).slice(0, 6);
        if (oppLands.length) lines.push('別人最貴的地：' + oppLands.map(t => t.pos + '.' + t.name + '（' + t.ownerName + (t.level ? ' ' + t.level + '級' : '') + ' 租$' + t.rent + (t.districtComplete ? ' 集區雙倍' : '') + '）').join('、'));
        const districts = {};
        task.tiles.filter(t => t.type === 'land').forEach(t => {
          const d = districts[t.districtName] = districts[t.districtName] || { total: 0, mine: 0, empty: 0 };
          d.total++; if (t.owner === me) d.mine++; if (t.owner < 0) d.empty++;
        });
        const near = Object.keys(districts).filter(k => districts[k].mine > 0)
          .map(k => k + ' ' + districts[k].mine + '／' + districts[k].total + '（空地 ' + districts[k].empty + '）');
        if (near.length) lines.push('你有地的區：' + near.join('、') + '（集滿整區過路費雙倍）');
        if (task.myCards && task.myCards.length) lines.push('你的卡：' + task.myCards.map(c => c.use).join('；'));
        if (risk.length) lines.push('前方付租風險全表：' + risk.map(r => r.steps + '步 ' + r.name + ' $' + r.rent).join('、'));
      } else if (task.myCards && task.myCards.length) {
        lines.push('手牌：' + task.myCardsText + '（用途看 task.myCards）');
      }
      return { pace: PACE, text: head + '\n' + lines.join('\n'),
        myRank, pending: p, riskAhead: risk };
    }
    if (GAME === 'sketch' || GAME === 'draw') {
      return { pace: PACE, text: head + (fast
        ? '\n畫圖：簡單線條快速交圖，不追求精緻；猜圖：看圖直接猜，不展開推理。'
        : '\n畫圖：畫清楚一點；猜圖：仔細看細節再猜。') };
    }
  } catch (e) { return { pace: PACE, text: head }; }
  return { pace: PACE, text: head };
}
function buildAndWriteState() {
    const task = taskInfo(); task.pace = PACE; task.paceSummary = paceSummary(task);
    const state = {
      ts: Date.now(), name: NAME, game: GAME, gameName: GAME_NAME, pace: PACE, paceLabel: PACE_LABEL, connected: S.connected, joined: S.joined, closed: S.closed || null,
      room: S.token ? { name: S.roomName, token: S.token, code: S.roomCode || null } : null,
      phase: S.phase, round: S.round, me: S.me,
      seats: S.seats.map(s => ({ name: s.name, on: !!s.on, host: s.id === S.hostId })),
      players: S.who.map((w, i) => ({ index: i, name: w.name,
        score: IS_BANQI ? ((S.wins || {})[w.id] || 0)
          : GAME === 'eleven' && S.v ? S.v.money[i]
          : GAME === 'boom' ? ((S.wins || {})[w.id] || 0)
          : IS_BIG2 && S.v ? S.v.seats[i].money
          : GAME === 'mahjong' && S.v ? S.v.players[i].score
          : IS_RICHMAN && S.v && S.v.players[i] ? S.v.players[i].cash + S.v.players[i].assets
          : S.v && S.v.score ? S.v.score[i] : 0,
        done: S.v && S.v.done ? !!S.v.done[i] : false })),
      secondsLeft: S.deadline ? Math.max(0, Math.round((S.deadline - Date.now()) / 1000)) : null,
      needAction: !!task.need || ['pick', 'draw', 'guess', 'judge', 'vote', 'move'].includes(task.kind),
      hostName: wantHostName || null, hostVerified: S.hostVerified, warning: S.warning || null,
      task, chatLog: S.chatLog, emoLog: S.emoLog, lastResult: S.lastResult
    };
    const tmp = path.join(WORK, 'state.json.tmp');
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
    fs.renameSync(tmp, path.join(WORK, 'state.json'));
}
function log(s) { console.log(new Date().toISOString() + ' ' + s); }

/* ---------- 指令：work/cmd/*.json，結果寫 work/result-<id>.json ---------- */
function act(type, extra) {
  const m = Object.assign(IS_BANQI ? { r: S.round, ply: S.v ? S.v.ply : 0 } : IS_DRAW ? { r: S.round } : { r: S.round, k: stage() }, extra || {});
  if (IS_DRAW && (type === 'submit' || type === 'reopen')) m.step = S.v.step;
  if (IS_DRAW && type === 'award') m.k = S.phase;
  if (type === 'submit') m.v = Date.now();
  if (IS_BANQI ? type === 'move' : IS_DRAW ? (type === 'submit' || type === 'award') : ['submit', 'guess', 'judge', 'vote'].includes(type)) S.mine = { type, m, at: Date.now() };
  if (type === 'reopen') S.mine = null;
  toHost(type, m);
}
function loadStrokes(cmd) {
  let data = cmd.strokes || cmd.ink;
  if (!data && cmd.file) data = JSON.parse(fs.readFileSync(path.resolve(cmd.file), 'utf8'));
  if (!data) throw new Error('沒有 strokes 內容或 file');
  if (Array.isArray(data) && data.length && Array.isArray(data[0])) { // 直接給遊戲 ink
    if (!D.goodInk(data)) throw new Error('ink 不符合遊戲格式');
    return D.pack(data);
  }
  return strokesToInk(Array.isArray(data) ? data : data.strokes);
}
function doCommand(cmd) {
  const t0 = Date.now();
  const done = (ok, msg, extra) => Object.assign({ id: cmd.id, ok, msg, ms: Date.now() - t0, phase: S.phase }, extra || {});
  try {
    if (IS_NEW && !['emo', 'chat', 'sync', 'drop', 'leave', 'quit'].includes(cmd.cmd)) return newCommand(cmd, done);
    switch (cmd.cmd) {
      case 'pick': {
        if (S.phase !== 'pick' || S.me < 0) return done(false, '現在不是選題目階段（' + S.phase + '）');
        if (cmd.own) { act('pick', { t: String(cmd.own).slice(0, 16) }); return done(true, '已自訂題目「' + cmd.own + '」'); }
        const c = Number(cmd.c);
        if (!(c >= 0 && c < S.v.choices[S.me].length)) return done(false, '選項編號不對');
        act('pick', { c }); return done(true, '已選「' + S.v.choices[S.me][c] + '」');
      }
      case 'preview': {
        const ink = loadStrokes(cmd);
        const file = path.join(WORK, 'img', 'preview.png');
        const px = renderInkPNG(ink, file, 720);
        return done(true, '預覽圖好了', { previewPng: file, inkSize: D.inkSize(ink), inkMax: D.INK_MAX, nonWhitePx: px });
      }
      case 'draw': {
        const canDraw = IS_DRAW ? (S.phase === 'play' && S.v && D.kind(S.v.step) === 'draw' && !S.v.done[S.me]) : S.phase === 'draw';
        if (!canDraw || S.me < 0) return done(false, '現在不是我畫圖的階段（' + S.phase + '）');
        const ink = loadStrokes(cmd);
        const file = path.join(WORK, 'img', 'my-drawing-r' + S.round + (IS_DRAW ? '-s' + S.v.step : '') + '.png');
        renderInkPNG(ink, file, 720);
        const myBook = IS_DRAW ? D.bookOf(S.v.n, S.v.step, S.me) : S.me, myStep = IS_DRAW ? S.v.step : 0;
        act('submit', { d: ink });
        S.pages[myBook + '-' + myStep] = { v: S.mine.m.v, d: ink };
        return done(true, '圖已交出', { previewPng: file, inkSize: D.inkSize(ink) });
      }
      case 'reopen':
        if (IS_DRAW ? !(S.phase === 'play' && S.v && S.v.done[S.me]) : S.phase !== 'draw') return done(false, '現在不能拿回來改（' + S.phase + '）');
        act('reopen'); return done(true, '已拿回來，可以重畫再交');
      case 'guess': {
        if (IS_DRAW) {
          if (S.phase !== 'play' || S.me < 0 || D.kind(S.v.step) !== 'guess') return done(false, '現在不是我猜的階段（' + S.phase + '）');
          if (S.v.done[S.me]) return done(false, '這一棒已經猜過了（想改用 cmd reopen）');
          const text = String(cmd.text || '').trim().slice(0, 16);
          if (!text) return done(false, '猜的內容是空的');
          act('submit', { t: text });
          S.pages[D.bookOf(S.v.n, S.v.step, S.me) + '-' + S.v.step] = { v: S.mine.m.v, t: text };
          return done(true, '已猜「' + text + '」');
        }
        if (S.phase !== 'guess' || S.me < 0 || S.v.at === S.me) return done(false, '現在不是我猜的階段（' + S.phase + '）');
        if (S.v.done[S.me]) return done(false, '已經猜過了，一張只能猜一次');
        act('guess', { t: String(cmd.text || '').slice(0, 16) });
        return done(true, '已猜「' + cmd.text + '」');
      }
      case 'judge': {
        if (S.phase !== 'judge' || !S.v || S.v.at !== S.me) return done(false, '現在不是我評分（' + S.phase + '）');
        let marks;
        if (Array.isArray(cmd.l)) marks = cmd.l.map(x => x === 1 ? 1 : 0);
        else { marks = S.who.map(() => 0); (cmd.correct || []).forEach(i => { if (marks[i] != null && i !== S.me) marks[i] = 1; }); }
        act('judge', { l: marks });
        return done(true, '已評分公布');
      }
      case 'vote': {
        if (IS_DRAW && (S.phase === 'vote' || S.phase === 'vote2')) {
          const id = String(cmd.b == null ? '' : cmd.b), pic = (S.v.pics || []).filter(x => x.id === id)[0];
          if (S.me < 0 || !pic || pic.by === S.me) return done(false, '不能投自己畫的，或圖編號不對（看 state options 的 id）');
          if (S.v.done[S.me]) return done(false, '這一獎已經投過了');
          act('award', { b: id }); return done(true, '已投「' + pic.t + '」' + S.who[pic.by].name + ' 畫的（' + (S.phase === 'vote2' ? '畫得最好看' : '最好笑') + '）');
        }
        if (IS_DRAW) {
          const j = S.v && S.v.now;
          if (S.phase !== 'show' || S.me < 0 || !j || j.by.indexOf(S.me) >= 0) return done(false, '現在不是我評分（' + S.phase + '）');
          const y = cmd.y === 1 || cmd.y === 'yes' ? 1 : cmd.y === -1 || cmd.y === 'no' ? -1 : 0;
          if (!y) return done(false, '評分要用 cmd vote yes 或 cmd vote no');
          act('vote', { b: S.v.pos[0], s: S.v.pos[1] - 1, y });
          return done(true, y === 1 ? '已投猜對 ⭕' : '已投沒猜對 ❌');
        }
        if ((S.phase !== 'vote' && S.phase !== 'vote2') || S.me < 0) return done(false, '現在不是投票階段（' + S.phase + '）');
        const b = Number(cmd.b);
        if (b === S.me || !(b >= 0 && b < S.who.length) || !(S.v.ver[b][0] > 0)) return done(false, '不能投自己、沒畫的，或編號不對');
        if (S.v.done[S.me]) return done(false, '這一獎已經投過了');
        act('vote', { b }); return done(true, '已投給 ' + S.who[b].name + '（' + (S.phase === 'vote2' ? '畫得最好' : '最好笑') + '）');
      }
      case 'move': {
        if (!IS_BANQI) return done(false, 'move 是暗棋指令（bot 要 --game banqi）');
        const v = S.v;
        if (S.phase !== 'playing' || S.me < 0 || !v || v.over) return done(false, '現在不是下棋階段（' + S.phase + '）');
        if (v.turn !== S.me) return done(false, '還沒輪到你，輪到 ' + (S.who[v.turn] ? S.who[v.turn].name : '對方'));
        const cell = x => { const m = /^([a-d])([1-8])$/i.exec(String(x || '').trim()); return m ? (Number(m[2]) - 1) * 4 + 'abcd'.indexOf(m[1].toLowerCase()) : -1; };
        let mv = null, label = '';
        if (cmd.stop) {
          if (v.run < 0) return done(false, '現在不是連吃，不能停手');
          mv = { stop: 1 }; label = '停手';
        } else if (cmd.flip != null) {
          const f = cell(cmd.flip);
          if (f < 0) return done(false, '格子要用 a1～d8，例如 cmd move flip b3');
          if (v.run >= 0) return done(false, '連吃中只能用同一顆繼續吃，或 cmd move stop');
          if (v.cells[f] !== BQ.HID) return done(false, coord(f) + ' 不是蓋著的棋（' + cellText(v.cells[f]).trim() + '）');
          mv = { f }; label = '翻 ' + coord(f);
        } else {
          const a = cell(cmd.from), b = cell(cmd.to);
          if (a < 0 || b < 0) return done(false, '格子要用 a1～d8，例如 cmd move a1 a2');
          if (!v.colors) return done(false, '還沒翻出顏色，先翻一顆：cmd move flip <格子>');
          if (v.run >= 0 && a !== v.run) return done(false, '連吃中只能用 ' + coord(v.run) + ' 繼續吃，或 cmd move stop');
          const p = v.cells[a];
          if (!p || p === BQ.HID || BQ.colorOf(p) !== v.colors[S.me]) return done(false, coord(a) + ' 不是你的棋（' + cellText(p).trim() + '）');
          const legal = v.run >= 0 ? BQ.capsFrom(v.cells, a) : BQ.targets(v.cells, a);
          if (!legal.includes(b)) return done(false, cellText(p).trim() + ' ' + coord(a) + '→' + coord(b) + ' 不合規則，看 state 的 legalMoves');
          mv = { a, b }; label = coord(a) + '→' + coord(b) + (v.cells[b] ? ' 吃' + cellText(v.cells[b]).trim() : '');
        }
        act('move', { m: mv });
        return done(true, '已下：' + label);
      }
      case 'resign':
        if (!IS_BANQI || S.phase !== 'playing' || S.me < 0) return done(false, '現在不能認輸（' + S.phase + '）');
        act('resign'); return done(true, '已認輸');
      case 'back':
        if (!IS_BANQI || S.phase === 'playing') return done(false, '現在不能換觀戰（' + S.phase + '）');
        act('back'); return done(true, '已排到觀戰，換下一位上場');
      case 'emo': {
        if (IS_NEW) return done(false, GAME_NAME + '沒有表情，用 cmd chat 打字');
        const e = Number(cmd.e);
        if (!EMOS[e]) return done(false, '表情編號 0-5：' + EMOS.join(' '));
        act('emo', { e }); return done(true, '已送表情 ' + EMOS[e]);
      }
      case 'chat': {
        const text = String(cmd.text || '').trim().slice(0, 80);
        if (!text) return done(false, '聊天內容是空的');
        if (IS_BIG2) { toHost('chat', { text }); return done(true, '已送聊天（同房）'); }
        if (GAME === 'mahjong') { toHost('chat', { text, id: myId + '-' + Date.now().toString(36) }); return done(true, '已送聊天（同房）'); }
        publish(HALL + '/chat', { type: 'hall-chat', id: myId + '-' + Date.now().toString(36),
          clientId: myId, name: NAME, avatar: AVATAR, text, room: S.roomName || '', ts: Date.now() }, 1);
        return done(true, '已送聊天（大廳聊天，開打後家人畫面不一定看得到，建議用 emo）');
      }
      case 'sync': toHost(syncType()); return done(true, '已跟房主要最新畫面');
      case 'drop': transport.drop(Number(cmd.ms) || 3000); return done(true, '模擬斷線 ' + (cmd.ms || 3000) + 'ms');
      case 'leave': {
        if (IS_BIG2) { S.leftRoom = true; S.readyFlag = false; S.readyRound = -1; S.mine = null; }
        toHost(IS_BIG2 || GAME === 'mahjong' ? 'leave' : 'bye'); // big2 → b2-leave，房主照協定把座位標 left/代打
        S.joined = false; S.closed = '我離開了'; writeState(); return done(true, '已離開房間'); }
      case 'quit': setTimeout(() => process.exit(0), 200); return done(true, 'bot 結束');
      default: return done(false, '不認得的指令：' + cmd.cmd);
    }
  } catch (e) { return done(false, String(e.message || e)); }
}
function pollCmds() {
  let files = [];
  try { files = fs.readdirSync(path.join(WORK, 'cmd')).filter(f => f.endsWith('.json')).sort(); } catch (e) {}
  for (const f of files) {
    const p = path.join(WORK, 'cmd', f);
    let cmd;
    try { cmd = JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { continue; } // 寫到一半，等下一輪
    try { fs.unlinkSync(p); } catch (e) {}
    cmd.id = cmd.id || f.replace(/\.json$/, '');
    const result = doCommand(cmd);
    if (result.ok && !S.connected && cmd.cmd !== 'quit')
      result.msg += '（目前斷線中，重連後會自動送出）';
    S.lastResult = result;
    fs.writeFileSync(path.join(WORK, 'result-' + cmd.id + '.json'), JSON.stringify(result, null, 2));
    log('指令 ' + cmd.cmd + ' → ' + (result.ok ? 'OK' : '失敗') + ' ' + result.msg + '（' + result.ms + 'ms）');
    writeState();
  }
}
setInterval(pollCmds, 150);
if (process.stdin.isTTY || hasFlag('stdin')) {
  const rl = require('readline').createInterface({ input: process.stdin });
  rl.on('line', line => {
    line = line.trim(); if (!line) return;
    let cmd; try { cmd = JSON.parse(line); } catch (e) { console.log('stdin 要一行一個 JSON 指令'); return; }
    console.log(JSON.stringify(doCommand(cmd))); writeState();
  });
}

/* ---------- 心跳與重連 ---------- */
transport.on('connect', () => {
  S.connected = true; log('已連上' + (arg('fake-bus', '') ? '假匯流排' : ' MQTT broker'));
  transport.subscribe(HALL + '/rooms', 0);
  transport.subscribe(HALL + '/chat', 1);
  transport.subscribe(HALL + '/presence', 0);
  publishPresence();
  if (S.token) { subscribeRoom(); knock(); setTimeout(() => { if (!S.joined) knock(); }, 700); toHost(syncType()); }
  writeState();
});
transport.on('close', () => { S.connected = false; log('連線斷了，等重連'); writeState(); });
transport.on('message', onMessage);

setInterval(() => { // beat：跟客人端一樣每 2 秒報平安/補漏/重送
  if (!S.connected) return;
  if (S.token) {
    if (!S.joined && !S.closed) knock();
    else if (S.joined) {
      // ready 明確送 true/false（房主只在 settled 且同局時採用）：沒按就送 false，清掉房主端殘留的 ready
      if (IS_BIG2) toHost('ping', { ready: S.phase === 'settled' && S.readyFlag && S.readyRound === S.round, round: S.round }, 0);
      else if (GAME === 'mahjong') toHost('ping', {}, 0);
      else if (IS_NEW) toHost('ping', {}, 0);
      else toHost('ping', IS_BANQI ? { rev: S.rev } : { need: missing() }, 0);
      if (S.mine && Date.now() - S.mine.at > 4000) { S.mine.at = Date.now(); toHost(S.mine.type, S.mine.m); }
      if (S.pendingMj && Date.now() - S.pendingMj.at > 2000) { S.pendingMj.at = Date.now(); toHost('action', { id: S.pendingMj.id, action: S.pendingMj.action }); }
    }
  }
}, PING_MS);
setInterval(publishPresence, 4000);
setInterval(writeState, 1000); // 倒數秒數更新
let searchLogAt = 0;
setInterval(() => { // 找房/進房逾時防呆：講清楚卡在哪，逾時停下來回報，不無限等
  if (S.closed) return;
  const now = Date.now();
  if (!S.token) {
    if (now - S.startedAt > SEARCH_TIMEOUT_MS) {
      const wrong = roomCandidates().filter(r => hostMatch(r) === 0);
      closeRoom('找了 ' + Math.round(SEARCH_TIMEOUT_MS / 1000) + ' 秒還沒找到' + GAME_NAME + '房間' +
        (wantRoomName ? '「' + wantRoomName + '」' : '') + (wantHostName ? '（房主「' + wantHostName + '」）' : '') +
        (wrong.length ? '；有同名房間但房主是「' + wrong[0].hostName + '」，不是邀請寫的房主，所以沒進去' : ''),
        '告訴家人沒找到房間，請確認房間還開著、遊戲/房名/房主和邀請寫的一樣，重新開房後再邀請一次');
    } else if (now - S.startedAt > 30000 && now - searchLogAt > 30000) {
      searchLogAt = now;
      log('找了 ' + Math.round((now - S.startedAt) / 1000) + ' 秒還沒找到' + GAME_NAME + '房間，確認房主有開房、房名正確');
      writeState();
    }
  } else if (S.joined) {
    S.joiningSince = 0; // 已進房就清掉計時；房主交棒時 joined 會短暫變 false，要重新計時不能用舊的
  } else if (!S.joiningSince) {
    S.joiningSince = now;
  } else if (now - S.joiningSince > JOIN_TIMEOUT_MS) {
    closeRoom('找到房間「' + S.roomName + '」但等了 ' + Math.round(JOIN_TIMEOUT_MS / 1000) + ' 秒房主都沒回應，房間可能已關閉',
      '告訴家人進不了房，請確認房間還開著，重新邀請一次');
  }
}, 1000);

if (S.token) S.joiningSince = Date.now();
log(NAME + ' 玩家小程式啟動，work=' + WORK + (S.token ? '，直接進房間 token' : '，在大廳找房間'));
writeState();
