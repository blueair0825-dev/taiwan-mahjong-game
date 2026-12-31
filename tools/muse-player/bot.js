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
const GAMES = { sketch: '超級猜一猜', draw: '傳情畫意', banqi: '暗棋', eleven: '十一點半', boom: '爆炸貓', big2: '大老二', idiot2: '白癡大老二', mahjong: '台灣麻將' };
const GAME = GAMES[arg('game', 'sketch')] ? arg('game', 'sketch') : 'sketch';
const GAME_NAME = GAMES[GAME];
const IS_DRAW = GAME === 'draw';
const IS_BANQI = GAME === 'banqi';
const IS_BIG2 = GAME === 'big2' || GAME === 'idiot2';
const IS_IDIOT = GAME === 'idiot2';
const IS_NEW = ['eleven', 'boom', 'big2', 'idiot2', 'mahjong'].includes(GAME);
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

const S = {
  connected: false, joined: false, closed: '', token: token || null, roomName: wantRoomName || '',
  hostId: '', epoch: 0, rev: 0, round: 0, phase: 'searching', seats: [], who: [], me: -1,
  v: null, total: {}, pages: {}, lack: {}, deadline: 0, mine: null, bak: null,
  chatLog: [], emoLog: [], lastResult: null, startedAt: Date.now(), searchingSince: Date.now(),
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
  return publish(topicToHost(), stamp(Object.assign({ game: GAME, type, id: myId }, extra)), qos);
}
function syncType() { return GAME === 'mahjong' ? 'resync' : 'sync'; }
function myInfo() { return { id: myId, name: NAME, avatar: AVATAR }; }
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
        publish(topicGuest('all'), { game: GAME, type: 'handoff', he: S.epoch, hid, to: next.id, b: m.b }, 1); // hid 保持原房主，接手的人才知道誰離開了（暗棋算離開的人輸）
        log('房主交棒給我，已轉交給 ' + next.name);
        setTimeout(knock, 800);
      } else {
        S.closed = '房主離開且沒有其他真人可接手，bot 不當房主，這局停在這裡';
        log(S.closed);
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
  S.dice = v.dice || null; S.rollEnd = v.roll > 0 ? Date.now() + v.roll : 0;
  if (S.mine && (S.phase === 'room' || (IS_BANQI ? (!S.v || S.v.ply !== S.mine.m.ply) : IS_DRAW ? (S.phase !== 'play' || S.mine.m.step !== (S.v && S.v.step)) : S.mine.m.k !== stage()) || (S.v && S.v.done && S.v.done[S.me]))) S.mine = null;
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
      : msg.type === GAME + '-room';
    if (isAd && /^[0-9a-f]{20,80}$/.test(msg.roomId || ''))
      roomsSeen[msg.roomId] = { roomId: msg.roomId, hostId: msg.hostClientId || '', name: String(msg.name || ''), humans: msg.humans, playing: msg.status === 'playing', roomCode: msg.roomCode || '', ts: Date.now() };
    if (msg.type === GAME + '-closed' || msg.type === 'room-closed') delete roomsSeen[msg.roomId];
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
  if (msg.type === 'closed') { S.closed = '房主關閉房間了'; S.joined = false; }
  else if (msg.type === 'full') { S.closed = '房間滿了'; S.joined = false; }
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
function maybePickRoom() {
  if (S.token) return;
  const list = Object.values(roomsSeen).filter(r => Date.now() - r.ts < 12000);
  let pick = null;
  if (wantRoomName) pick = list.filter(r => r.name === wantRoomName).sort((a, b) => b.ts - a.ts)[0];
  else if (wantLatest) pick = list.sort((a, b) => (a.playing - b.playing) || (b.ts - a.ts))[0];
  if (!pick) return;
  S.token = pick.roomId; S.roomName = pick.name; S.hostId = pick.hostId; S.phase = 'room'; S.roomCode = pick.roomCode || '';
  log('找到房間「' + pick.name + '」，加入中');
  subscribeRoom(); knock(); setTimeout(knock, 600); setTimeout(knock, 1300);
  writeState();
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
    return;
  }
  if (['guess', 'judge', 'reveal'].includes(S.phase)) renderPage(S.v.at, 0, 'guess');
  if (S.phase === 'vote') for (let b = 0; b < S.v.n; b++) if (b !== S.me) renderPage(b, 0, 'vote');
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
    return { kind: 'guess', step: v.step, imagePng: pr.d ? renderPage(book, pr.from, 'guess') : null,
      hint: baton + (pr.none ? '，沒有圖，自己編一個：cmd guess <詞>' : '，看 imagePng 寫下你猜的：cmd guess <詞>') };
  }
  if (S.phase === 'show' || S.phase === 'over') {
    const [b, pg] = v.pos, step = pg - 1, owner = S.who[b] ? S.who[b].name : '?';
    const base = { book: b, page: pg, owner, pos: v.pos };
    if (S.phase === 'over') return Object.assign(base, { kind: 'over', hint: '這局結束，等房主再開一局（不再開就 leave、quit）',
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
function nm(i) { return S.who[i] ? S.who[i].name : '玩家' + i; }
function secLeft() { return S.deadline ? Math.max(0, Math.round((S.deadline - Date.now()) / 1000)) : null; }

/* 十一點半／爆炸貓 pack（跟 sketch 同形狀：seats/who/g/ms） */
function gotPack(v) {
  if (!v || !Array.isArray(v.seats) || !Array.isArray(v.who)) return;
  if (S.joined && v.rev < S.rev) return;
  if (!v.seats.some(s => s && s.id === myId)) return;
  if (v.round !== S.round) { S.mine = null; S.secret = null; }
  S.joined = true; S.rev = v.rev; S.round = v.round; S.roomName = String(v.name || S.roomName).slice(0, 16);
  if (v.host) S.hostId = v.host;
  S.phase = v.phase; S.seats = v.seats; S.who = v.who; S.me = playerOf(myId);
  S.v = v.phase === 'room' ? null : v.g; S.readyList = v.ready || []; S.wins = v.wins || {};
  clock(v.ms);
  if (S.mine && S.v && S.mine.m.ply !== S.v.ply) S.mine = null;
  if (GAME === 'boom' && S.v && S.me >= 0 && S.secret && S.secret.sv !== S.v.sv[S.me]) { /* 手牌版本落後，跟房主要 */ toHost('sync'); }
  writeState();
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
  if (view.spectator) { S.closed = '被安排成觀戰了（房間已開打或坐滿），bot 不觀戰偷看，等下一局或離開'; }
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

function newTaskInfo() {
  if (S.closed) return { kind: 'closed', hint: S.closed };
  if (!S.token) return { kind: 'searching', hint: '在大廳找' + GAME_NAME + '房間' + (wantRoomName ? '「' + wantRoomName + '」' : '') + '，等房主開房' };
  if (!S.joined) return { kind: 'joining', hint: '加入房間中，等房主回應' };
  if (GAME === 'eleven' || GAME === 'boom') {
    if (S.phase === 'room' || !S.v) return { kind: 'room', hint: '在房間等房主開始（目前 ' + S.seats.filter(s => s.on).length + ' 人）' };
    return GAME === 'eleven' ? elevenTask() : boomTask();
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
  if (GAME === 'eleven' || GAME === 'boom') {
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
  if (GAME === 'eleven' || GAME === 'boom') {
    if (msg.game !== GAME) return false;
    if (hearHeir(msg)) { writeState(); return true; }
    if (msg.type === 'closed') { S.closed = '房主關閉房間了'; S.joined = false; }
    else if (msg.type === 'full') { S.closed = '房間滿了'; S.joined = false; }
    else if (msg.type === 'again') { S.joined = false; knock(); }
    else if (msg.type === 'beat') { if (S.joined && msg.rev > S.rev) toHost('sync'); }
    else if (msg.type === 'mine') { if (msg.s) { S.secret = { a: msg.s.a, c: msg.s.c, r: msg.r, k: msg.k }; writeState(); return true; } }
    else if (msg.type === 'hand') { if (msg.s) { S.secret = msg.s; writeState(); return true; } }
    else if (msg.type === 'view') { gotPack(msg.v); return true; }
    writeState(); return true;
  }
  if (IS_BIG2) {
    if (msg.game !== 'big2') return false;
    if (S.leftRoom) return true; // 已 leave：後續 view/closed 都不理，state 維持離開
    if (msg.epoch != null && msg.epoch < S.epoch) return true;
    if (msg.type === 'b2-handoff') { S.closed = '房主離開交棒，bot 不當房主，這局停在這裡'; S.joined = false; writeState(); return true; }
    if (msg.epoch != null) S.epoch = msg.epoch;
    if (msg.type === 'b2-view') gotBig2View(msg.view);
    else if (msg.type === 'b2-pong') { if (msg.no && S.v && S.v.no !== msg.no) toHost('sync'); }
    else if (msg.type === 'b2-closed') { S.closed = '房主離開了，房間結束了'; S.joined = false; }
    else if (msg.type === 'b2-reject') { S.closed = msg.reason || '進不了這個房間'; S.joined = false; }
    else if (msg.type === 'b2-kicked') { S.closed = '房主請你離開了'; S.joined = false; }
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
    if (msg.spectator) S.closed = '被安排成觀戰了，bot 不觀戰偷看';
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
  else if (msg.type === 'reject') { S.closed = msg.reason === 'full' ? '房間滿了' : msg.reason === 'started' ? '遊戲已經開始且沒有電腦位置' : '進不了這個房間'; S.joined = false; }
  else if (msg.type === 'kicked') { S.closed = '房主請你離開了'; S.joined = false; }
  else if (msg.type === 'handoff') { S.closed = '房主離開交棒，bot 不當房主，這局停在這裡'; S.joined = false; }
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
  if (!S.token) return { kind: 'searching', hint: '在大廳找' + GAME_NAME + '房間' + (wantRoomName ? '「' + wantRoomName + '」' : '') + '，等房主開房' };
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
      : { kind: 'guess', artist: S.who[v.at].name, imagePng: renderPage(v.at, 0, 'guess'), hint: '看 imagePng 猜詞：cmd guess <詞>（只能猜一次）' };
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
  if (S.phase === 'vote') return done
    ? { kind: 'wait', hint: '已投票，等大家投完' }
    : { kind: 'vote', options: S.who.map((w, b) => b === me ? null : { index: b, name: w.name, imagePng: renderPage(b, 0, 'vote') }).filter(o => o && o.imagePng),
        hint: '投最好笑：看 options 的圖，cmd vote <編號>（不能投自己）' };
  if (S.phase === 'over') return { kind: 'over', hint: '這局結束，等房主再開一局',
    standings: S.who.map((w, i) => ({ name: w.name, score: v.score[i], total: S.total[w.id] || 0 })).sort((a, b) => b.score - a.score) };
  return { kind: S.phase, hint: '' };
}
let stateTimer = 0;
function writeState() {
  if (stateTimer) return;
  stateTimer = setTimeout(() => {
    stateTimer = 0;
    const task = taskInfo();
    const state = {
      ts: Date.now(), name: NAME, game: GAME, gameName: GAME_NAME, connected: S.connected, joined: S.joined, closed: S.closed || null,
      room: S.token ? { name: S.roomName, token: S.token, code: S.roomCode || null } : null,
      phase: S.phase, round: S.round, me: S.me,
      seats: S.seats.map(s => ({ name: s.name, on: !!s.on, host: s.id === S.hostId })),
      players: S.who.map((w, i) => ({ index: i, name: w.name,
        score: IS_BANQI ? ((S.wins || {})[w.id] || 0)
          : GAME === 'eleven' && S.v ? S.v.money[i]
          : GAME === 'boom' ? ((S.wins || {})[w.id] || 0)
          : IS_BIG2 && S.v ? S.v.seats[i].money
          : GAME === 'mahjong' && S.v ? S.v.players[i].score
          : S.v && S.v.score ? S.v.score[i] : 0,
        done: S.v && S.v.done ? !!S.v.done[i] : false })),
      secondsLeft: S.deadline ? Math.max(0, Math.round((S.deadline - Date.now()) / 1000)) : null,
      needAction: !!task.need || ['pick', 'draw', 'guess', 'judge', 'vote', 'move'].includes(task.kind),
      task, chatLog: S.chatLog, emoLog: S.emoLog, lastResult: S.lastResult
    };
    const tmp = path.join(WORK, 'state.json.tmp');
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
    fs.renameSync(tmp, path.join(WORK, 'state.json'));
  }, 30);
}
function log(s) { console.log(new Date().toISOString() + ' ' + s); }

/* ---------- 指令：work/cmd/*.json，結果寫 work/result-<id>.json ---------- */
function act(type, extra) {
  const m = Object.assign(IS_BANQI ? { r: S.round, ply: S.v ? S.v.ply : 0 } : IS_DRAW ? { r: S.round } : { r: S.round, k: stage() }, extra || {});
  if (IS_DRAW && (type === 'submit' || type === 'reopen')) m.step = S.v.step;
  if (type === 'submit') m.v = Date.now();
  if (IS_BANQI ? type === 'move' : IS_DRAW ? type === 'submit' : ['submit', 'guess', 'judge', 'vote'].includes(type)) S.mine = { type, m, at: Date.now() };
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
        if (IS_DRAW) {
          const j = S.v && S.v.now;
          if (S.phase !== 'show' || S.me < 0 || !j || j.by.indexOf(S.me) >= 0) return done(false, '現在不是我評分（' + S.phase + '）');
          const y = cmd.y === 1 || cmd.y === 'yes' ? 1 : cmd.y === -1 || cmd.y === 'no' ? -1 : 0;
          if (!y) return done(false, '評分要用 cmd vote yes 或 cmd vote no');
          act('vote', { b: S.v.pos[0], s: S.v.pos[1] - 1, y });
          return done(true, y === 1 ? '已投猜對 ⭕' : '已投沒猜對 ❌');
        }
        if (S.phase !== 'vote' || S.me < 0) return done(false, '現在不是投票階段（' + S.phase + '）');
        const b = Number(cmd.b);
        if (b === S.me || !(b >= 0 && b < S.who.length)) return done(false, '不能投自己或編號不對');
        act('vote', { b }); return done(true, '已投給 ' + S.who[b].name);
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
setInterval(() => { // 找房間太久先講清楚卡在哪
  if (!S.token && Date.now() - S.searchingSince > 30000 && !S.closed) {
    log('找了 30 秒還沒找到' + GAME_NAME + '房間' + (wantRoomName ? '「' + wantRoomName + '」' : '') + '，確認房主有開房、房名正確');
    S.searchingSince = Date.now();
  }
}, 5000);

log(NAME + ' 玩家小程式啟動，work=' + WORK + (S.token ? '，直接進房間 token' : '，在大廳找房間'));
writeState();
