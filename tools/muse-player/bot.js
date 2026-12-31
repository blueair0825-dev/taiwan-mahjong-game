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
const GAME = ['draw', 'sketch', 'banqi'].includes(arg('game', 'sketch')) ? arg('game', 'sketch') : 'sketch';
const GAME_NAME = GAME === 'draw' ? '傳情畫意' : GAME === 'banqi' ? '暗棋' : '超級猜一猜';
const IS_DRAW = GAME === 'draw';
const IS_BANQI = GAME === 'banqi';
const BQ = IS_BANQI ? require(path.join(process.env.MUSE_PLAYER_GAME_DIR || process.env.RIN_GAME_DIR || path.join(__dirname, '..', '..'), 'banqi-engine.js')) : null;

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
  chatLog: [], emoLog: [], lastResult: null, startedAt: Date.now(), searchingSince: Date.now()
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
  return publish(topicToHost(), stamp(Object.assign({ game: GAME, type, id: myId }, extra || {})), qos);
}
function myInfo() { return { id: myId, name: NAME, avatar: AVATAR }; }
function playerOf(id) { return S.who.findIndex(w => w.id === id); }
function stage() { return S.v ? S.v.phase + '/' + S.v.at : ''; }

function subscribeRoom() {
  transport.subscribe(topicGuest(myId), 1);
  transport.subscribe(topicGuest('all'), 1);
}
function knock() { toHost('join', myInfo()); }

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
  const g = S.v, out = [], now = Date.now(); if (!g || IS_BANQI) return out;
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
    if (msg.type === GAME + '-room' && /^[0-9a-f]{20,80}$/.test(msg.roomId || ''))
      roomsSeen[msg.roomId] = { roomId: msg.roomId, hostId: msg.hostClientId || '', name: String(msg.name || ''), humans: msg.humans, playing: msg.status === 'playing', ts: Date.now() };
    if (msg.type === GAME + '-closed') delete roomsSeen[msg.roomId];
    maybePickRoom(); return;
  }
  if (topic === HALL + '/chat' && msg.type === 'hall-chat' && msg.clientId !== myId) {
    S.chatLog.push({ from: String(msg.name || '家人').slice(0, 10), text: String(msg.text || '').slice(0, 80), ts: Date.now() });
    S.chatLog = S.chatLog.slice(-20); writeState(); return;
  }
  if (topic === HALL + '/presence' && msg.type === 'name-check' && msg.name === NAME) { publishPresence(); return; }
  if (!S.token || (topic !== topicGuest(myId) && topic !== topicGuest('all'))) return;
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
  S.token = pick.roomId; S.roomName = pick.name; S.hostId = pick.hostId; S.phase = 'room';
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
  if (!S.v || IS_BANQI) return;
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
function taskInfo() {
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
      room: S.token ? { name: S.roomName, token: S.token } : null,
      phase: S.phase, round: S.round, me: S.me,
      seats: S.seats.map(s => ({ name: s.name, on: !!s.on, host: s.id === S.hostId })),
      players: S.who.map((w, i) => ({ index: i, name: w.name, score: IS_BANQI ? ((S.wins || {})[w.id] || 0) : S.v ? S.v.score[i] : 0, done: S.v && S.v.done ? !!S.v.done[i] : false })),
      secondsLeft: S.deadline ? Math.max(0, Math.round((S.deadline - Date.now()) / 1000)) : null,
      needAction: ['pick', 'draw', 'guess', 'judge', 'vote', 'move'].includes(task.kind),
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
        const e = Number(cmd.e);
        if (!EMOS[e]) return done(false, '表情編號 0-5：' + EMOS.join(' '));
        act('emo', { e }); return done(true, '已送表情 ' + EMOS[e]);
      }
      case 'chat': {
        const text = String(cmd.text || '').trim().slice(0, 80);
        if (!text) return done(false, '聊天內容是空的');
        publish(HALL + '/chat', { type: 'hall-chat', id: myId + '-' + Date.now().toString(36),
          clientId: myId, name: NAME, avatar: AVATAR, text, room: S.roomName || '', ts: Date.now() }, 1);
        return done(true, '已送聊天（大廳聊天，開打後家人畫面不一定看得到，建議用 emo）');
      }
      case 'sync': toHost('sync'); return done(true, '已跟房主要最新畫面');
      case 'drop': transport.drop(Number(cmd.ms) || 3000); return done(true, '模擬斷線 ' + (cmd.ms || 3000) + 'ms');
      case 'leave': toHost('bye'); S.joined = false; S.closed = '我離開了'; writeState(); return done(true, '已離開房間');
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
  if (S.token) { subscribeRoom(); knock(); setTimeout(() => { if (!S.joined) knock(); }, 700); toHost('sync'); }
  writeState();
});
transport.on('close', () => { S.connected = false; log('連線斷了，等重連'); writeState(); });
transport.on('message', onMessage);

setInterval(() => { // beat：跟客人端一樣每 2 秒報平安/補漏/重送
  if (!S.connected) return;
  if (S.token) {
    if (!S.joined && !S.closed) knock();
    else if (S.joined) {
      toHost('ping', IS_BANQI ? { rev: S.rev } : { need: missing() }, 0);
      if (S.mine && Date.now() - S.mine.at > 4000) { S.mine.at = Date.now(); toHost(S.mine.type, S.mine.m); }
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
