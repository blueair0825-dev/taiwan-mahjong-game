#!/usr/bin/env node
/* 連線亂玩測試：開好幾間房，每間 5 支模擬手機（4 人打、多的觀戰），隨機切到背景、斷線、重新整理、
   離開再回來、開關代打、關掉房主，然後讓大家都回來，檢查牌局有沒有接著打下去。
   用法：node tests/online-chaos.js [秒數=70] [種類,逗號分隔=mj,mj,mj,b2,i2]
   需要 Chrome。連線、排行榜都是本機假的，外面的網路全部擋掉，碰不到家人的大廳。時間加速 6 倍。 */
'use strict';
var http = require('http'), fs = require('fs'), path = require('path'), cp = require('child_process'), os = require('os');
var ROOT = path.resolve(process.env.GAME_DIR || path.join(__dirname, '..')), K = 6, SECS = Number(process.argv[2]) || 70;
var KINDS = (process.argv[3] || 'mj,mj,mj,b2,i2').split(','), PEOPLE = 5, T0 = Date.now();
var CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
function pick(a) { return a[Math.floor(Math.random() * a.length)]; }
var problems = {}, stats = { rounds: 0, events: {}, hands: 0, records: 0, hostSwaps: 0 };
function bad(room, kind, detail) {
  var p = problems[kind] = problems[kind] || { n: 0, room: room.id, detail: detail, log: room.log.slice(-14) }; p.n++;
}

/* ---------- 放進每一支手機的程式：時間加速、假連線、自動玩家 ---------- */
function inject(K, T0) {
  var RD = Date, rs = window.setTimeout.bind(window), ri = window.setInterval.bind(window), frozen = false, late = [];
  var vnow = function () { return Math.round(T0 + (RD.now() - T0) * K); };
  function VD() { return arguments.length ? Reflect.construct(RD, arguments, new.target || RD) : new.target ? new RD(vnow()) : new RD(vnow()).toString(); }
  VD.now = vnow; VD.parse = RD.parse; VD.UTC = RD.UTC; VD.prototype = RD.prototype; window.Date = VD;
  window.setTimeout = function (f, ms) { var a = [].slice.call(arguments, 2); return rs(function () { if (frozen) late.push(function () { f.apply(null, a); }); else f.apply(null, a); }, (ms || 0) / K); };
  window.setInterval = function (f, ms) { return ri(function () { if (!frozen) f(); }, Math.max(4, (ms || 0) / K)); };
  try {
    ['voice-blocked=1', 'music=0', 'sfx=0', 'announce=0', 'announce-turn=0', 'discard-zoom=0', 'discard-pause=' + (T0 % 2 ? 0 : 1000)].forEach(function (x) { x = x.split('='); localStorage.setItem('catmj-' + x[0], x[1]); });
  } catch (e) {}
  var rf = window.fetch.bind(window);
  window.fetch = function (u, o) { u = String(u); var i = u.indexOf('firebasedatabase.app'); return rf(i < 0 ? u : '/fb' + u.slice(i + 20), o); };
  /* 假 MQTT：照順序送、斷線時重要訊息排隊、收不到離線期間的訊息 */
  var C = null, up = true, out = [], sending = false, dying = false;
  window.addEventListener('beforeunload', function () { dying = true; }, true);
  function pump() {
    if (sending || !out.length || !up || frozen) return;
    sending = true; var b = out.splice(0);
    rf('/pub', { method: 'POST', body: JSON.stringify(b) }).then(function () { sending = false; pump(); }, function () { sending = false; });
  }
  var ROOMY = /\/(guest|tohost)/;
  window.mqtt = { connect: function () {
    var h = {}, subs = {}, es = null, mute = 0, c = C = { connected: false,
      on: function (k, f) { (h[k] = h[k] || []).push(f); return c; }, subscribe: function (t) { subs[t] = 1; if (mute === 1 && ROOMY.test(t)) mute = 0; },
      mute: function (n) { mute = n; }, muted: function () { return mute; }, stream: { destroy: function () { mute = 0; c.drop(); if (up && !frozen) rs(function () { if (up && !frozen) c.go(); }, 2000 / K); } }, // 1：重新登記房間就好；2：要整條重連 unsubscribe: function (t) { delete subs[t]; },
      end: function () { c.connected = false; if (es) es.close(); c.ended = true; },
      publish: function (t, p, o, cb) {
        cb = typeof o === 'function' ? o : cb; var q = o && o.qos || 0;
        if (dying) { if (up) navigator.sendBeacon('/pub', JSON.stringify([[t, String(p)]])); }
        else if (c.connected || q) { out.push([t, String(p)]); pump(); }
        if (cb) cb();
      } };
    function em(k, a, b) { (h[k] || []).forEach(function (f) { f(a, b); }); }
    c.go = function () { if (c.ended) return; if (es) es.close(); subs = {}; es = new EventSource('/sub');
      es.onopen = function () { if (!up || frozen || c.ended) return; c.connected = true; em('connect'); pump(); };
      es.onmessage = function (e) { if (!up || frozen || c.ended) return; JSON.parse(e.data).forEach(function (m) { if (subs[m[0]] && !(mute && ROOMY.test(m[0]))) em('message', m[0], m[1]); }); }; };
    c.drop = function () { if (es) es.close(); es = null; if (c.connected) { c.connected = false; em('close'); em('offline'); } };
    c.go(); return c;
  } };
  function vis(hid) {
    Object.defineProperty(document, 'hidden', { configurable: true, get: function () { return hid; } });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: function () { return hid ? 'hidden' : 'visible'; } });
    document.dispatchEvent(new Event('visibilitychange'));
  }
  var $ = function (i) { return document.getElementById(i); }, shown = function (e) { return e && e.offsetParent !== null; };
  function S() { return window.__mjPerf && __mjPerf.state; }
  function B() { return window.Big2 && Big2._state; }
  var X = window.__X = {
    hide: function (freeze) { vis(true); rs(function () { if (freeze) { frozen = true; if (C) { C.connected = false; } } }, 60); },
    show: function () { if (frozen) { frozen = false; var l = late; late = []; if (C) { C.drop(); rs(function () { C.go(); }, 60); } l.forEach(function (f) { rs(f, 0); }); } vis(false); },
    net: function (on) { up = on; if (!C) return; if (on) C.go(); else C.drop(); },
    mute: function (n) { if (C) C.mute(n); }, muted: function () { return C ? C.muted() : 0; },
    idle: function () { var s = S(); return !!s && s.screen === 'hall' && !s.mode && !s.big2Active; },
    enter: function (n) { $('entry-nickname').value = n; $('btn-enter-hall').click(); },
    rooms: function (kind) { // 進得去的按鈕
      var id = { mj: 'hall-rooms', b2: 'hall-big2-rooms', i2: 'hall-idiot2-rooms' }[kind];
      __big2Bridge.setHallView({ mj: 'mahjong', b2: 'big2', i2: 'idiot2' }[kind]);
      return [].slice.call($(id).querySelectorAll('button')).filter(function (b) { return !b.disabled; });
    },
    join: function (kind) { var b = X.rooms(kind); if (!b.length) return false; b[0].click(); return b[0].textContent; },
    create: function (kind) { X.rooms(kind); (kind === 'mj' ? $('btn-hall-create') : $(kind === 'b2' ? 'hall-big2' : 'hall-idiot2').querySelector('button[id*=create]')).click(); },
    start: function (kind) { $(kind === 'mj' ? 'btn-start-match' : 'b2-btn-start').click(); },
    leave: function (kind) { // 照畫面走：選單離開 → 確認扣分
      if (kind === 'mj') { if (S().screen === 'lobby') $('btn-leave-lobby').click(); else { $('btn-exit').click(); } }
      else if (B().phase === 'lobby' || (B().view && B().view.phase === 'lobby')) $('b2-btn-lobby-leave').click(); else $('b2-menu-leave').click();
      ['leave-confirm-overlay:btn-leave-confirm-yes', 'home-confirm-overlay:btn-home-confirm-yes', 'leave-confirm-overlay:btn-leave-confirm-yes'].forEach(function (x) {
        x = x.split(':'); if (!$(x[0]).classList.contains('hidden')) $(x[1]).click(); });
    },
    auto: function (kind) { $(kind === 'mj' ? 'btn-autoplay' : 'b2-menu-auto').click(); },
    autoOff: function (kind) {
      if (kind === 'mj') { var s = S(); if (s.inMatch && !s.spectator && s.view && s.view.players[s.mySeat] && s.view.players[s.mySeat].autoplay) { s.myAutoplay = true; $('btn-autoplay').click(); } }
      else { var b = B(), v = b.view; if (v && v.phase !== 'lobby' && !v.spectator && v.seats[v.mySeat] && v.seats[v.mySeat].auto) $('b2-menu-auto').click(); }
    },
    role: function (kind) { // 觀戰的人想上場／打牌的人想觀戰
      if (kind === 'mj') { var t = document.querySelector('[data-act=takeover]'); if (t) t.click(); else if (shown($('btn-switch-role'))) $('btn-switch-role').click(); }
      else { var r = $('b2-btn-role'); if (!shown(r)) r = $('b2-btn-settle-role'); if (shown(r)) r.click(); }
    }
  };
  function mjBot() {
    var s = S(), v = s && s.view; if (!v || s.spectator || s.screen !== 'game') return;
    if (v.phase === 'over' || v.phase === 'matchOver') {
      var f = $('btn-next-force'); if (f) { f.click(); return; }
      if (v.next && !v.next.ready[s.mySeat] && $('btn-next-ready')) $('btn-next-ready').click(); return;
    }
    if (s.pendingAction || (v.players[s.mySeat] && v.players[s.mySeat].autoplay)) return;
    var o = v.claimOptions, so = v.selfOptions || {}, go = __mjPerf.sendAction, r = Math.random();
    if (o) return go(o.hu ? { kind: 'hu' } : o.kong && r < 0.6 ? { kind: 'kong' } : o.pong && r < 0.5 ? { kind: 'pong' } : o.chi && r < 0.3 ? { kind: 'chi', chiTiles: o.chi[0] } : { kind: 'pass' });
    if (!v.myTurn) return;
    if (so.hu) return go({ kind: 'selfhu' });
    if (so.ankong && so.ankong.length && r < 0.5) return go({ kind: 'ankong', tile: so.ankong[0] });
    if (so.addkong && so.addkong.length && r < 0.5) return go({ kind: 'addkong', meldIdx: so.addkong[0] });
    var h = MJ.discardHint(v); go({ kind: 'discard', tile: h && h.tile != null ? h.tile : v.myHand[v.myHand.length - 1] });
  }
  var b2try = 0;
  function b2Bot() {
    var b = B(), v = b && b.view; if (!v || !b.active || b.spectator) return;
    if (v.phase === 'settled') { if (!b.myReady) $('b2-btn-next').click(); else if (v.forceOk && shown($('b2-btn-force'))) $('b2-btn-force').click(); return; }
    if (v.phase !== 'playing' || v.turn !== b.mySeat || v.seats[b.mySeat].auto) { b2try = 0; return; }
    if (b2try === 0) $('b2-btn-hint').click();
    else if (b2try === 1) $('b2-btn-play').click(); else if (b2try === 2) $('b2-btn-connect').click(); else $('b2-btn-pass').click();
    b2try = (b2try + 1) % 4;
  }
  function digest(v) { // 牌桌上大家都看得到的東西
    return [v.handNumber, v.phase, v.current, v.dealer, v.players.map(function (p) { return p.score + ':' + p.handCount + ':' + p.discards.join('.') + ':' + p.melds.length + ':' + p.flowers.length; }).join('/')].join('|');
  }
  function b2digest(v) { return [v.round, v.phase, v.turn, v.counts || v.seats.map(function (s) { return s && s.count; }), v.seats.map(function (s) { return s && s.money; })].join('|'); }
  var hist = [], errs = [], last = '', lastAt = 0;
  window.addEventListener('error', function (e) { errs.push(String(e.error && e.error.stack || e.message).split('\n').slice(0, 3).join(' ← ')); });
  window.addEventListener('unhandledrejection', function (e) { errs.push('Promise ' + String(e.reason && e.reason.stack || e.reason).slice(0, 200)); });
  function note(d) { if (d !== last) { last = d; lastAt = RD.now(); hist.push([d, RD.now()]); if (hist.length > 60) hist.shift(); } }
  function hostCheck(s) {
    var g = s.game; if (!g || !g.wall || s.dicePending || g.phase === 'idle') return;
    note(digest(g.viewFor(0)));
    if (g.tileConservation() !== 144) errs.push('牌數不是 144：' + g.tileConservation() + ' ' + g.phase);
    var t = g.players.reduce(function (a, p) { return a + p.score; }, 0); if (t !== 4 * g.money.startScore) errs.push('四家金額加起來不對：' + t);
  }
  ri(function () {
    if (frozen || !S()) return;
    var s = S(), b = B();
    try {
      if (s.mode === 'host') hostCheck(s); else if (s.mode === 'guest' && s.view) note(digest(s.view));
      else if (b && b.active && b.view) {
        note(b2digest(b.view));
        if (b.mode === 'host' && b.game) { var a = []; b.game.hands.forEach(function (h) { a = a.concat(h); }); b.game.history.forEach(function (h) { h.forEach(function (e) { a = a.concat(e.cards); }); });
          if (new Set(a).size !== 52 || a.length !== 52) errs.push('大老二不是 52 張'); }
      }
    } catch (e) { errs.push('檢查時出錯 ' + e.stack.split('\n').slice(0, 3).join(' ← ')); }
  }, 40);
  ri(function () { if (!frozen && !X.lazy && S() && Math.random() < 0.6) { try { if (B() && B().active) b2Bot(); else mjBot(); } catch (e) { errs.push('操作時出錯 ' + e.stack.split('\n').slice(0, 3).join(' ← ')); } } }, 110);
  X.probe = function () {
    var s = S(); if (!s) return null; var b = B(), b2 = b && b.active, e = errs.splice(0), v = b2 ? b.view : s.view;
    return { cid: s.clientId, name: s.nickname, screen: s.screen, mode: b2 ? b.mode : s.mode, spec: b2 ? b.spectator : s.spectator, token: s.token, up: !!(C && C.connected),
      phase: b2 ? (b.view ? b.view.phase : b.phase) : s.mode === 'host' ? (s.game ? s.game.phase : 'lobby') : (s.view ? s.view.phase : 'lobby'),
      waitLobby: b2 ? !(b.view && b.view.phase !== 'lobby') : s.screen === 'lobby', people: b2 ? b.seats.filter(function (x) { return x && !x.ai; }).length : s.lobbySeats.filter(Boolean).length,
      epoch: b2 ? b.epoch : s.hostEpoch, last: last, still: RD.now() - lastAt, hist: hist.slice(-40).map(function (x) { return x[0]; }), errs: e,
      hand: s.game && s.game.phase === 'over' ? s.matchId + '#' + s.game.handNumber : null,
      turn: v ? (b2 ? 'turn ' + v.turn + ' me ' + b.mySeat + ' ' + v.seats.map(function (x) { return x ? x.name + (x.ai ? '電' : '') + (x.auto ? '代' : '') + (x.connected ? '' : '斷') + (x.ready ? '✓' : '') : '空'; })
        : 'cur ' + v.current + ' me ' + s.mySeat + ' ' + v.players.map(function (p) { return p.name + (p.isAI ? '電' : '') + (p.autoplay ? '代' : '') + (p.away ? '離' : ''); }) + ' ' + JSON.stringify(v.next || '') + JSON.stringify(v.claimOptions || '')) : '',
      toast: $('toast').textContent, pend: !!s.pendingAction };
  };
}

/* ---------- 本機假伺服器：網頁、連線、排行榜 ---------- */
function serve(room) {
  var subs = new Set(), db = room.db = {};
  var s = http.createServer(function (q, r) {
    var u = decodeURIComponent(q.url.split('?')[0]), b = '';
    if (u === '/sub') { r.writeHead(200, { 'content-type': 'text/event-stream' }); r.write(':\n\n'); subs.add(r); q.on('close', function () { subs.delete(r); }); return; }
    if (u === '/pub') { q.on('data', function (d) { b += d; }).on('end', function () { subs.forEach(function (x) { x.write('data: ' + b + '\n\n'); }); r.end(); }); return; }
    if (u.indexOf('/fb/') === 0) {
      var one = /matches\/([^/]+)\.json$/.exec(u); r.setHeader('content-type', 'application/json');
      if (q.method === 'PUT') { q.on('data', function (d) { b += d; }).on('end', function () { if (one) db[one[1]] = JSON.parse(b); r.end(b); }); return; }
      r.end(JSON.stringify(one ? db[one[1]] || null : /matches\.json$/.test(u) ? db : null)); return;
    }
    var f = path.join(ROOT, u === '/' ? 'index.html' : u);
    if (u === '/sw.js' || f.indexOf(ROOT) || !fs.existsSync(f)) { r.writeHead(404); r.end(); return; }
    r.setHeader('content-type', ({ '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' }[path.extname(f)] || 'text/plain') + ';charset=utf-8');
    var d = fs.readFileSync(f); if (u === '/') d = d.toString().replace(/<script src="https:[^>]*><\/script>/g, '').replace(/<link[^>]*https:[^>]*>/g, '');
    r.end(d);
  });
  return new Promise(function (ok) { s.listen(0, '127.0.0.1', function () { room.base = 'http://localhost:' + s.address().port + '/'; ok(s); }); });
}

async function main() {
  var prof = fs.mkdtempSync(path.join(os.tmpdir(), 'mj-chaos-')), servers = [];
  var ch = cp.spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + prof, '--no-first-run', '--mute-audio', '--disable-gpu',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1', 'about:blank'], { stdio: 'ignore' });
  try {
    var pf = path.join(prof, 'DevToolsActivePort'); for (var i = 0; i < 100 && !fs.existsSync(pf); i++) await sleep(100); await sleep(200);
    var L = fs.readFileSync(pf, 'utf8').trim().split('\n'), ws = new WebSocket('ws://127.0.0.1:' + L[0] + L[1]), id = 0, wait = {};
    await new Promise(function (r) { ws.onopen = r; });
    ws.onmessage = function (e) { var m = JSON.parse(e.data); if (m.id && wait[m.id]) { wait[m.id](m); delete wait[m.id]; } };
    var send = function (method, params, sessionId) { return new Promise(function (r) { wait[++id] = r; ws.send(JSON.stringify({ id: id, method: method, params: params || {}, sessionId: sessionId })); }); };
    var page = async function (room, name) {
      var c = (await send('Target.createBrowserContext')).result.browserContextId, t = (await send('Target.createTarget', { url: 'about:blank', browserContextId: c })).result.targetId;
      var s = (await send('Target.attachToTarget', { targetId: t, flatten: true })).result.sessionId;
      await send('Page.enable', {}, s); await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }, s);
      await send('Page.addScriptToEvaluateOnNewDocument', { source: '(' + inject + ')(' + K + ',' + T0 + ')' }, s);
      await send('Page.navigate', { url: room.base }, s);
      var P = { name: name, busyTill: 0, ev: async function (x) { var r = await send('Runtime.evaluate', { expression: x, returnByValue: true, userGesture: true }, s);
        if (r.error || r.result.exceptionDetails) return { err: r.error ? r.error.message : r.result.exceptionDetails.exception.description }; return r.result.result.value; },
        reload: function () { return send('Page.reload', {}, s); }, go: function () { return send('Page.navigate', { url: room.base }, s); }, blank: function () { return send('Page.navigate', { url: 'about:blank' }, s); } };
      for (var k = 0; k < 60; k++) { if (await P.ev('!!(window.__X&&window.__mjPerf&&window.Big2)') === true) break; await sleep(100); }
      await sleep(150); await P.ev('__X.enter(' + JSON.stringify(name) + ')'); return P;
    };
    await Promise.all(KINDS.map(async function (kind, n) {
      var room = { id: kind + (n + 1), kind: kind, log: [], hands: {}, epoch: {} }; servers.push(await serve(room));
      room.pages = await Promise.all(['阿明', '小美', '阿公', '叔叔', '妹妹'].slice(0, PEOPLE).map(function (x) { return page(room, x); }));
      await play(room);
      var rec = Object.keys(room.db).map(function (k) { return Object.assign({ id: k }, room.db[k]); }), real = rec.filter(function (r) { return !r.leave; });
      stats.records += real.length; stats.hands += Object.keys(room.hands).length;
      real.forEach(function (r) { var t = r.players.reduce(function (a, p) { return a + p.money; }, 0); if (t) bad(room, '排行榜紀錄的金額加起來不是 0', r.id + ' ' + t); });
      real.forEach(function (a, i) { real.slice(i + 1).forEach(function (b) {
        if (Math.abs(a.ts - b.ts) < 60000 && a.players.some(function (p) { return p.money; }) && JSON.stringify(a.players.map(function (p) { return [p.name, p.money]; })) === JSON.stringify(b.players.map(function (p) { return [p.name, p.money]; }))) bad(room, '同一局可能重複計分', a.id + ' / ' + b.id); }); });
    }));
  } finally {
    ch.kill(); servers.forEach(function (s) { s.close(); s.closeAllConnections(); }); await sleep(800);
    try { fs.rmSync(prof, { recursive: true, force: true, maxRetries: 5 }); } catch (e) {}
  }
}

async function probe(room) {
  return Promise.all(room.pages.map(async function (p) {
    var x = await p.ev('window.__X&&__X.probe?__X.probe():null'); if (!x || x.err) return null; x.p = p;
    x.errs.forEach(function (e) { bad(room, '程式錯誤：' + e.replace(/localhost:\d+/g, '').slice(0, 260), p.name + '，' + x.screen + '/' + x.phase); });
    if (x.hand) room.hands[x.hand] = 1; if (x.mode === 'host' && x.epoch > (room.epoch[x.token] || 0)) { room.epoch[x.token] = x.epoch; stats.hostSwaps++; }
    return x;
  }));
}
/* 沒在房間裡的人自己走回房間；都沒房間就開一間；人到齊就開始 */
async function gather(room, ps, now) {
  var inRoom = ps.filter(function (x) { return x && x.mode; });
  for (var x of ps) {
    if (!x || x.mode || x.p.off || now < x.p.busyTill) continue;
    if (x.screen !== 'hall') { if (x.screen === 'entry') await x.p.ev('__X.enter(' + JSON.stringify(x.p.name) + ')'); x.p.busyTill = now + 400; continue; }
    var j = await x.p.ev('__X.join("' + room.kind + '")');
    if (j && !j.err) { room.log.push(x.p.name + ' 按「' + j + '」'); x.p.busyTill = now + 1200; continue; }
    if (!inRoom.length && now - (room.made || 0) > 5000) { room.made = now; room.log.push(x.p.name + ' 開房間'); await x.p.ev('__X.create("' + room.kind + '")'); x.p.busyTill = now + 1500; }
  }
  var h = ps.filter(function (x) { return x && x.mode === 'host' && x.waitLobby && !x.p.off; })[0];
  if (h && now - (room.startAt || 0) > 6000) { room.lobbyAt = room.lobbyAt || now; if (h.people >= 4 || now - room.lobbyAt > 5000) { room.lobbyAt = 0; room.startAt = now; room.log.push(h.p.name + ' 開始遊戲'); await h.p.ev('__X.start("' + room.kind + '")'); } }
}
async function mess(room, ps, now) { // 隨機搗亂一下
  var x = pick(ps.filter(function (x) { return x && !x.p.off && x.mode; })); if (!x) return;
  if (Math.random() < 0.5) x = ps.filter(function (y) { return y && y.mode === 'host' && !y.p.off; })[0] || x; // 多找房主麻煩
  var act = pick(['背景', '背景', '背景睡著', '背景睡著', '斷網', '斷網', '重新整理', '離開', '代打', '代打', '換角色', '發呆', '關掉網頁', '收不到消息', '收不到消息', '收不到消息']), p = x.p, ms = 500 + Math.random() * 11000;
  var who = p.name + (x.mode === 'host' ? '(房主)' : x.spec ? '(觀戰)' : '');
  room.log.push('〔' + Math.round((now - T0) / 1000 * K) + 's〕' + who + ' ' + act + (/背景|斷網|發呆|關掉/.test(act) ? Math.round(ms * K / 1000) + '秒' : '') + ' @' + x.phase);
  stats.events[act] = (stats.events[act] || 0) + 1;
  function later(f) { p.off = true; p.back = async function () { p.back = null; await f(); p.off = false; p.busyTill = Date.now() + 700; }; p.backAt = now + ms; }
  if (/背景/.test(act)) { await p.ev('__X.hide(' + (act === '背景睡著') + ')'); later(function () { return p.ev('__X.show()'); }); }
  else if (act === '斷網') { await p.ev('__X.net(false)'); later(function () { return p.ev('__X.net(true)'); }); }
  else if (act === '發呆') { await p.ev('__X.lazy=true'); later(function () { return p.ev('__X.lazy=false'); }); }
  else if (act === '關掉網頁') { await p.blank(); later(function () { return p.go(); }); }
  else if (act === '收不到消息') { await p.ev('__X.mute(' + (Math.random() < 0.5 ? 1 : 2) + ')'); }
  else if (act === '重新整理') { await p.reload(); p.busyTill = now + 1500; }
  else if (act === '離開') { var r = await p.ev('__X.leave("' + room.kind + '")'); if (r && r.err) bad(room, '離開按鈕出錯', r.err); p.busyTill = now + 600 + Math.random() * 4000; }
  else if (act === '代打') await p.ev('__X.auto("' + room.kind + '")');
  else await p.ev('__X.role("' + room.kind + '")');
}
function show(ps) { return ps.map(function (x) { return x ? x.p.name + '｜' + [x.screen, x.mode, x.spec ? '觀戰' : '', x.phase, '第' + x.epoch + '任', x.up ? '' : '沒連上', x.pend ? '動作未確認' : '', '停' + Math.round(x.still * K / 1000) + 's', x.turn, '「' + x.toast + '」'].filter(Boolean).join(' ') : '（沒開）'; }).join('\n      '); }
async function play(room) {
  var end = T0 + SECS * 1000;
  while (Date.now() + 34000 < end || !room.did) {
    room.did = true;
    var ps, now, messEnd = Date.now() + 15000, next = Date.now() + 2500;
    while ((now = Date.now()) < messEnd) { // 大亂
      ps = await probe(room); await gather(room, ps, now);
      for (var p of room.pages) if (p.back && now > p.backAt) await p.back();
      if (now > next && ps.some(function (x) { return x && x.mode && !x.waitLobby; })) { await mess(room, ps, now); next = now + 200 + Math.random() * 1500; }
      await sleep(150);
    }
    room.log.push('—— 大家都回來 ——');
    for (var q of room.pages) if (q.back) await q.back();
    var calm = Date.now() + 14000;
    while ((now = Date.now()) < calm) { ps = await probe(room); await gather(room, ps, now); if (now > calm - 9000 && !room.offed) { room.offed = true; for (var o of room.pages) await o.ev('__X.autoOff("' + room.kind + '")'); } await sleep(250); }
    room.offed = false;
    // 檢查：10 秒內（遊戲時間 1 分鐘）
    var miss = {}, moved = false, two = 0, none = 0, n = 0, chk = Date.now() + 8000, h, hosts, marks = {};
    while ((now = Date.now()) < chk) {
      ps = await probe(room); await gather(room, ps, now); n++;
      hosts = ps.filter(function (x) { return x && x.mode === 'host'; }); h = hosts[0];
      if (hosts.length > 1) two++; if (!hosts.length) none++;
      if (h) { if (marks.first && marks.first !== h.last) moved = true; marks.first = marks.first || h.last; }
      ps.forEach(function (x, i) { var ok = x && x.mode && (x.mode === 'host' || (h && h.hist.indexOf(x.last) >= 0) || x.still < 1500); miss[i] = ok ? 0 : (miss[i] || 0) + 1; });
      await sleep(200);
    }
    stats.rounds++; if (process.env.SHOW) console.log(room.id + '\n      ' + room.log.slice(-30).join('\n      ') + '\n   狀態\n      ' + show(ps));
    var d = '\n      ' + show(ps);
    if (two > n * 0.8) bad(room, '同時有兩個房主', d);
    else if (none > n * 0.8) bad(room, '沒有房主', d);
    else if (!moved && h && !h.waitLobby) bad(room, '大家都在，牌局卻停住不動', d);
    else if (h && h.waitLobby) stats.inLobby = (stats.inLobby || 0) + 1;
    else ps.forEach(function (x, i) { if (miss[i] > n * 0.8) bad(room, x && x.mode ? '畫面跟房主不一樣，一直沒更新' : '回不到房間', (x ? x.p.name : room.pages[i].name) + d); });
  }
}
main().then(function () {
  console.log('檢查 ' + stats.rounds + ' 輪｜麻將結算 ' + stats.hands + ' 局、排行榜紀錄 ' + stats.records + ' 筆｜換房主 ' + stats.hostSwaps + ' 次｜檢查時還在等待房間 ' + (stats.inLobby || 0) + ' 輪');
  console.log('搗亂：' + Object.keys(stats.events).map(function (k) { return k + ' ' + stats.events[k]; }).join('、'));
  var ks = Object.keys(problems); if (!ks.length) { console.log('沒有發現問題 ✔'); process.exit(0); }
  console.log('發現 ' + ks.length + ' 類：');
  ks.sort(function (a, b) { return problems[b].n - problems[a].n; }).forEach(function (k) { var p = problems[k]; console.log('✗ ' + k + ' × ' + p.n + '（' + p.room + '）\n    ' + p.detail + '\n    經過：\n      ' + p.log.join('\n      ')); });
  process.exit(1);
}).catch(function (e) { console.error(e); process.exit(1); });
