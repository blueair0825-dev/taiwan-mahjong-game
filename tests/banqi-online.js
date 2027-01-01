#!/usr/bin/env node
/* 暗棋實際操作測試：用 Chrome 開好幾支模擬手機，照畫面上的按鈕玩單人、連線、觀戰，
   中途重新整理、斷線、離開，並檢查各種螢幕的版面。
   用法：node tests/banqi-online.js [全部=all｜solo｜net｜view]   截圖放在 SHOTS 指定的資料夾
   需要 Chrome。連線是本機假的，外面的網路全部擋掉，碰不到家人的大廳。時間加速。 */
'use strict';
var http = require('http'), fs = require('fs'), path = require('path'), cp = require('child_process'), os = require('os');
var ROOT = path.resolve(process.env.MJ_ROOT || path.join(__dirname, '..')), WHAT = process.argv[2] || 'all', SHOTS = process.env.SHOTS, K = 8;
var CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
var bad = 0, wire = [];
function ok(cond, name, more) { console.log((cond ? '  ✓ ' : '  ✗ ') + name + (cond || more == null ? '' : ' — ' + JSON.stringify(more))); if (!cond) bad++; }

function inject(K, old) {
  if (old) { var gcs0 = window.getComputedStyle; window.getComputedStyle = function (e, p) { var c = gcs0.call(window, e, p); return p && /^(none|normal)$/.test(c.content) ? new Proxy(c, { get: function (t, k) { var v = k === 'content' ? '' : t[k]; return typeof v === 'function' ? v.bind(t) : v; } }) : c; }; } // 舊 Safari：沒有 ::before 時 content 是空字串
  if (old) { var sup = CSS.supports.bind(CSS); CSS.supports = function (a, b) { return /aspect-ratio|inset|:has|dvh/.test(a + ' ' + b) ? false : b == null ? sup(a) : sup(a, b); }; }
  var rs = window.setTimeout.bind(window), ri = window.setInterval.bind(window), RD = Date, T = RD.now(), up = true, C = null, errs = window.__errs = [];
  function VD() { return arguments.length ? Reflect.construct(RD, arguments, new.target || RD) : new RD(VD.now()); }
  VD.now = function () { return Math.round(T + (RD.now() - T) * K); }; VD.parse = RD.parse; VD.UTC = RD.UTC; VD.prototype = RD.prototype; window.Date = VD;
  window.setTimeout = function (f, ms) { return rs(f, (ms || 0) / K); }; window.setInterval = function (f, ms) { return ri(f, Math.max(4, (ms || 0) / K)); };
  window.addEventListener('error', function (e) { errs.push(String(e.error && e.error.stack || e.message).slice(0, 300)); });
  window.addEventListener('unhandledrejection', function (e) { errs.push('Promise ' + String(e.reason && e.reason.stack || e.reason).slice(0, 200)); });
  try { ['voice-blocked', 'music', 'sfx'].forEach(function (k, i) { localStorage.setItem('catmj-' + k, i ? '0' : '1'); }); } catch (e) {}
  var out = [], busy = false, dying = false;
  ['beforeunload', 'pagehide'].forEach(function (k) { window.addEventListener(k, function () { dying = true; }, true); });
  function pump() { if (busy || !out.length || !up) return; busy = true; var b = out.splice(0); fetch('/pub', { method: 'POST', body: JSON.stringify(b) }).then(function () { busy = false; pump(); }, function () { busy = false; }); }
  window.mqtt = { connect: function () {
    var h = {}, subs = {}, es, c = C = { connected: false, on: function (k, f) { (h[k] = h[k] || []).push(f); return c; }, subscribe: function (t) { subs[t] = 1; }, unsubscribe: function (t) { delete subs[t]; }, end: function () {},
      publish: function (t, p) { if (!c.connected) return; if (dying) navigator.sendBeacon('/pub', JSON.stringify([[t, String(p)]])); else { out.push([t, String(p)]); pump(); } } };
    function em(k, a, b) { (h[k] || []).forEach(function (f) { f(a, b); }); }
    c.go = function () { subs = {}; es = new EventSource('/sub'); es.onopen = function () { c.connected = true; em('connect'); };
      es.onmessage = function (e) { if (up) JSON.parse(e.data).forEach(function (m) { if (subs[m[0]]) em('message', m[0], m[1]); }); }; };
    c.drop = function () { es.close(); c.connected = false; em('close'); }; if (window.__startOffline) up = false; else c.go(); return c; // __startOffline：一開始就連不上
  } };
  var $ = function (i) { return document.getElementById(i); }, vis = function (e) { return !!e && e.offsetParent !== null; };
  /* 一路監看：畫面高度突然跑掉、被捲動就記下來 */
  var odd = 0, run = 0; // 連續 8 次（約 0.25 秒）都不對才算，轉換大小的那一瞬間不算
  ri(function () {
    var a = $('app'), b = $('banqi'); if (!a || !b || !vis(b) || odd > 2) return; var x = a.getBoundingClientRect(), y = b.getBoundingClientRect(), g = $('bq-board').getBoundingClientRect(), H = document.documentElement.clientHeight;
    if (Math.abs(x.height - H) > 12 || y.top < -2 || y.bottom > H + 2 || g.top < y.top - 2 || g.bottom > y.bottom + 2) { if (++run !== 8) return; odd++; errs.push('畫面跑掉 ' + JSON.stringify({ app: [x.top, x.height], banqi: [y.top, y.height], board: [g.top, g.bottom], view: [innerWidth, innerHeight, H, screen.height], h: document.documentElement.style.getPropertyValue('--app-h'), phase: Banqi.debug().phase, sc: [scrollY, a.scrollTop, b.scrollTop] })); } else run = 0;
  }, 30);
  window.__T = {
    net: function (on) { up = on; if (on) C.go(); else C.drop(); },
    enter: function (n) { $('entry-nickname').value = n; $('btn-enter-hall').click(); },
    press: function (act, v) { var b = [].slice.call(document.querySelectorAll('#bq-panel [data-bq="' + act + '"]')).filter(function (x) { return vis(x) && !x.disabled && (v == null || x.dataset.v === String(v)); })[0]; if (!b) return false; b.click(); return true; },
    info: function () { var s = Banqi.debug(), n = BanqiNet.state; return { screen: __mjPerf.state.screen, active: s.active, net: s.net, phase: s.phase, me: s.me, panel: vis($('bq-panel')) ? $('bq-panel').innerText : '', status: $('bq-status').innerText,
      v: s.v && { cells: s.v.cells, turn: s.v.turn, run: s.v.run, over: s.v.over, ply: s.v.ply, colors: s.v.colors, chain: s.v.chain }, mode: n.mode, joined: n.joined, seats: n.seats.map(function (x) { return x.name + (x.on ? '' : '斷'); }), errs: errs.slice(),
      myTurn: s.phase === 'playing' && s.me >= 0 && s.v.turn === s.me && !s.v.over, abort: vis($('bq-abort')), stop: vis($('bq-stop')) }; },
    /* 真的點格子：輪到我就隨機選一個合規則的動作 */
    step: function (greedy) {
      var i = __T.info(), E = BanqiEngine; if (!i.myTurn || i.panel) return false; var v = Banqi.debug().v, ms = [];
      if (v.run >= 0) { var cs = E.capsFrom(v.cells, v.run); if (Math.random() < 0.3) { $('bq-stop').click(); return 'stop'; } ms = cs.map(function (b) { return [v.run, b]; }); }
      else { if (v.colors) ms = E.allMoves(v.cells, v.colors[i.me]); var caps = ms.filter(function (m) { return v.cells[m[1]]; }); if (greedy && caps.length) ms = caps; else v.cells.forEach(function (p, k) { if (p === 15) ms.push([k]); }); }
      var m = ms[Math.floor(Math.random() * ms.length)], cell = function (k) { return document.querySelector('.bq-cell[data-i="' + k + '"]'); };
      if (v.run < 0 && m.length > 1) { if (Banqi.debug().sel !== m[0]) cell(m[0]).click(); if (!cell(m[1]).matches('.go,.eat')) errs.push('目標格沒有標示 ' + m); }
      cell(m[m.length - 1]).click(); return m;
    },
    fit: function () { // 版面檢查：沒有東西跑出畫面、互相蓋到、字被切掉
      var r = function (e) { return e.getBoundingClientRect(); }, W = innerWidth, H = innerHeight, out = [], b = r($('bq-board')), els = ['bq-board', 'bq-opp', 'bq-mine', 'bq-menu', 'bq-status', 'bq-hint', 'bq-stop', 'bq-again'];
      els.forEach(function (i) { var e = $(i), q; if (!vis(e)) return; q = r(e); if (q.left < -1 || q.top < -1 || q.right > W + 1 || q.bottom > H + 1) out.push(i + ' 超出畫面 ' + [q.left, q.top, q.right, q.bottom].map(Math.round));
        if (i !== 'bq-board' && q.width && q.left < b.right - 1 && q.right > b.left + 1 && q.top < b.bottom - 1 && q.bottom > b.top + 1) out.push(i + ' 蓋到棋盤'); });
      [['bq-again', 'bq-opp'], ['bq-again', 'bq-menu'], ['bq-again', 'bq-hint'], ['bq-again', 'bq-status'], ['bq-opp', 'bq-menu'], ['bq-opp', 'bq-status'], ['bq-mine', 'bq-menu'], ['bq-mine', 'bq-status'], ['bq-mine', 'bq-stop'], ['bq-stop', 'bq-status'], ['bq-hint', 'bq-status'], ['bq-stop', 'bq-hint']].forEach(function (p) { if (!vis($(p[0])) || !vis($(p[1]))) return; var x = r($(p[0])), y = r($(p[1])); if (x.left < y.right - 1 && y.left < x.right - 1 && x.top < y.bottom - 1 && y.top < x.bottom - 1) out.push(p.join(' 疊到 ')); });
      [].forEach.call(document.querySelectorAll('.bq-plate'), function (p) { var a = r(p), v = p.querySelector('.avatar'), last = v && vis(v) ? r(v).bottom : 0; [].forEach.call(p.querySelectorAll('mark,.bq-name,.bq-color,.avatar'), function (e) { var q = r(e); if (q.width && (q.left < a.left - 1 || q.right > a.right + 1 || q.top < a.top - 1 || q.bottom > a.bottom + 1)) out.push(p.id + ' 放不下 ' + e.textContent.slice(0, 6) + [a.top - q.top, q.bottom - a.bottom].map(Math.round)); });
        [].forEach.call(p.querySelectorAll('mark'), function (m) { var q = r(m), n = r(p.querySelector('.bq-name')); if (q.height < 15 || q.top < last - 0.5) out.push('牌子蓋到上面 ' + m.textContent); last = q.bottom; if (Math.min(q.right, n.right) - Math.max(q.left, n.left) > 1 && Math.min(q.bottom, n.bottom) - Math.max(q.top, n.top) > 1) out.push('牌子蓋到名字'); if (n.width < 30) out.push('名字太窄 ' + Math.round(n.width)); }); });
      [].forEach.call(document.querySelectorAll('.bq-say>*'), function (e) { if (vis(e) && (r(e).right > W + 1 || r(e).bottom > H + 1 || e.scrollWidth > e.clientWidth + 1)) out.push('說明區放不下 ' + e.textContent); });
      var de = document.scrollingElement; if (innerWidth >= 390 && innerHeight >= 600 && !document.querySelector('.bq-chip').offsetHeight) out.push('吃掉的棋沒顯示');
      ['bq-opp', 'bq-mine'].forEach(function (i) { if (r($(i)).width < 78) out.push(i + ' 太窄 ' + Math.round(r($(i)).width)); });
      if (de.scrollHeight > H + 1 || de.scrollWidth > W + 1) out.push('整頁可以捲動');
      if (!document.querySelector('#bq-panel.hidden') && r($('bq-panel')).height < r($('banqi')).height - 8) out.push('面板沒有蓋滿');
      var bx = $('banqi'), pn = $('bq-panel'); if (bx.scrollTop || r(bx).top > 20) out.push('遊戲畫面被捲動 ' + bx.scrollTop + ' ' + Math.round(r(bx).top));
      return { bad: out, box: [bx.scrollHeight, bx.clientHeight, bx.scrollTop], rows: getComputedStyle(bx).gridTemplateRows, panel: vis(pn) && [pn.scrollHeight, pn.clientHeight], cell: Banqi.debug().cell, how: $('banqi').className + '/' + $('banqi').dataset.tight, use: Math.round(b.width * b.height / W / H * 100) };
    }
  };
}
/* OLD=1：假裝是 iPadOS 14.0～14.4 的 Safari。
   原本的 css 拿掉它不認得的寫法；old-ipad.css 裡 flex 的 gap 也讓它失效（只有 grid 有效），看補丁有沒有真的補好。 */
function oldSafari(f, d) {
  var n = path.basename(f); if (!/\.css$/.test(n) && n !== 'old-ipad.js') return d; d = d.toString();
  if (process.env.SAME_LOOK) d = d.replace(/\/\*TABLET\*\/[\s\S]*?\/\*ENDTABLET\*\//, ''); // 跟新瀏覽器比對時，平板專用的按鈕樣式不算
  if (n === 'old-ipad.js' && process.env.SAME_LOOK) d = d.replace('window.__oldIpad =', 'window.__noQuick ='); // 平板會先留按鈕的位置，比對時不算
  if (n === 'old-ipad.js') return d.replace(/cs\.columnGap/g, 'cs.scrollMarginLeft').replace(/cs\.rowGap/g, 'cs.scrollMarginTop').replace('function flexGapMissing() {', 'function flexGapMissing() { return true;');
  d = d.replace(/([;{\s])(inset|aspect-ratio|translate):/g, '$1x-no:').replace(/[^;{}]*:[^;{}]*\ddvh[^;{}]*(?=[;}])/g, 'x-no:0').replace(/([^{}]*:has\([^{}]*)\{/g, function (_, s) { return s.replace(/:has\(/g, ':x-has(') + '{'; });
  return '*{--grid:0}' + d.replace(/([;{])display:([\w-]+)(!important)?/g, function (_, a, v, m) { m = m || ''; return a + 'display:' + v + m + ';--grid:' + (/grid/.test(v) ? 1 : 0) + m; })
    .replace(/([;{])(row-|column-)?gap:([^;}!]+)(!important)?/g, function (_, a, k, v, imp) {
      var p = [], dep = 0, cur = ''; v.trim().split('').forEach(function (c) { if (c === '(') dep++; if (c === ')') dep--; if (c === ' ' && !dep) { p.push(cur); cur = ''; } else cur += c; }); p.push(cur); p = p.map(function (x) { return x === '0' ? '0px' : x; }); imp = imp || '';
      var g = p.map(function (x) { return 'calc(' + x + '*var(--grid))'; }).join(' ');
      return a + (k || '') + 'gap:' + g + imp + ';' + (k === 'row-' ? 'scroll-margin-top:' + p[0] : k ? 'scroll-margin-left:' + p[0] : 'scroll-margin:' + p[0] + ' 0px 0px ' + (p[1] || p[0])) + imp;
    });
}
function serve() {
  var subs = new Set();
  var s = http.createServer(function (q, r) {
    var u = decodeURIComponent(q.url.split('?')[0]), b = '';
    if (u === '/sub') { r.writeHead(200, { 'content-type': 'text/event-stream' }); r.write(':\n\n'); subs.add(r); q.on('close', function () { subs.delete(r); }); return; }
    if (u === '/pub') { q.on('data', function (d) { b += d; }).on('end', function () { JSON.parse(b).forEach(function (m) { wire.push(m); }); subs.forEach(function (x) { x.write('data: ' + b + '\n\n'); }); r.end(); }); return; }
    var f = path.join(ROOT, u === '/' ? 'index.html' : u);
    if (u === '/sw.js' || f.indexOf(ROOT) || !fs.existsSync(f)) { r.writeHead(404); r.end(); return; }
    r.setHeader('content-type', ({ '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.mp3': 'audio/mpeg', '.jpg': 'image/jpeg' }[path.extname(f)] || 'text/plain') + ';charset=utf-8');
    var d = fs.readFileSync(f);
    if (process.env.OLD) d = oldSafari(f, d);
    if (u === '/') d = d.toString().replace(/<script src="https:[^>]*><\/script>/g, '').replace(/<link[^>]*https:[^>]*>/g, '');
    r.end(d);
  });
  return new Promise(function (go) { s.listen(0, '127.0.0.1', function () { s.base = 'http://localhost:' + s.address().port + '/'; go(s); }); });
}
async function until(f, ms) { for (var t = Date.now(), r; Date.now() - t < (ms || 8000);) { r = await f(); if (r && !r.err) return r; await sleep(60); } return null; }

async function main(custom) {
  var prof = fs.mkdtempSync(path.join(os.tmpdir(), 'bq-')), srv = await serve();
  var ch = cp.spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + prof, '--no-first-run', '--mute-audio', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--disable-gpu', '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1', 'about:blank'], { stdio: 'ignore' });
  try {
    var pf = path.join(prof, 'DevToolsActivePort'); await until(function () { return fs.existsSync(pf); }, 15000); await sleep(300);
    var L = fs.readFileSync(pf, 'utf8').trim().split('\n'), ws = new WebSocket('ws://127.0.0.1:' + L[0] + L[1]), id = 0, wait = {};
    await new Promise(function (r) { ws.onopen = r; });
    ws.onmessage = function (e) { var m = JSON.parse(e.data); if (m.id && wait[m.id]) { wait[m.id](m); delete wait[m.id]; } };
    var send = function (method, params, sid) { return new Promise(function (r) { wait[++id] = r; ws.send(JSON.stringify({ id: id, method: method, params: params || {}, sessionId: sid })); }); };
    var phone = async function (name, w, h, k, bare) {
      var c = (await send('Target.createBrowserContext')).result.browserContextId, t = (await send('Target.createTarget', { url: 'about:blank', browserContextId: c })).result.targetId;
      var s = (await send('Target.attachToTarget', { targetId: t, flatten: true })).result.sessionId, P = { name: name };
      await send('Page.enable', {}, s); await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }, s); P.size = function (w, h) { return send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true }, s); };
      await P.size(w || 390, h || 760); await send('Page.addScriptToEvaluateOnNewDocument', { source: '(' + inject + ')(' + (k || K) + ',' + !!process.env.OLD + ')' }, s);
      P.ev = async function (x) { var r = await send('Runtime.evaluate', { expression: x, returnByValue: true, userGesture: true, awaitPromise: true }, s); if (r.error || r.result.exceptionDetails) return { err: r.error ? r.error.message : (r.result.exceptionDetails.exception || {}).description }; return r.result.result.value; };
      P.send = function (m, p) { return send(m, p || {}, s); };
      P.slow = function (n) { return send('Emulation.setCPUThrottlingRate', { rate: n }, s); };
      P.pre = function (x) { return send('Page.addScriptToEvaluateOnNewDocument', { source: x }, s); }; P.close = function () { return send('Target.disposeBrowserContext', { browserContextId: c }); };
      P.info = function () { return P.ev('__T.info()'); }; P.press = function (a, v) { return P.ev('__T.press(' + JSON.stringify(a) + ',' + JSON.stringify(v == null ? null : v) + ')'); };
      P.shot = async function (n) { if (!SHOTS) return; var r = await send('Page.captureScreenshot', { format: 'png' }, s); fs.writeFileSync(path.join(SHOTS, n + '.png'), Buffer.from(r.result.data, 'base64')); };
      P.go = async function (q) { await send('Page.navigate', { url: srv.base + (q || '') }, s); await until(function () { return P.ev('!!(window.__T&&window.Banqi&&window.__mjPerf&&performance.timing.domContentLoadedEventEnd)'); }); await sleep(100); };
      P.open = async function () { await until(function () { return P.ev('__mjPerf.state.screen==="hall"'); }, 3000); await P.ev('document.getElementById("btn-enter-banqi").click()'); };
      if (bare) return P;
      await P.go(); await P.ev('__T.enter(' + JSON.stringify(name) + ')'); await P.open(); return P;
    };
    var jobs = [];
    if (custom) { await custom(phone, srv.base); return; }
    if (WHAT === 'all' || WHAT === 'solo') jobs.push(solo(phone));
    if (WHAT === 'all' || WHAT === 'net') jobs.push(net(phone));
    if (WHAT === 'all' || WHAT === 'view') jobs.push(hall(phone));
    if (WHAT === 'all' || WHAT === 'view') for (var n = 0; n < 4; n++) jobs.push(views(phone, n));
    await Promise.all(jobs);
  } finally {
    ch.kill(); srv.close(); srv.closeAllConnections(); await sleep(600);
    try { fs.rmSync(prof, { recursive: true, force: true, maxRetries: 5 }); } catch (e) {}
  }
  console.log(bad ? '有 ' + bad + ' 項失敗 ✗' : '全部通過 ✔'); process.exit(bad ? 1 : 0);
}

/* ---------- 單人 ---------- */
async function solo(phone) {
  await Promise.all([0, 1].map(async function (old) { // old：手機裡存著以前「可連吃」的局
    var tag = '單人（' + (old ? '舊的連吃存檔' : '新局') + '）：', P = await phone('單人' + old);
    ok(!/連吃/.test((await P.info()).panel), tag + '首頁沒有連吃可以選'); await P.press('level', 'easy');
    if (old) {
      await P.ev('(function(){var E=BanqiEngine,g=E.newGame(0,null,true),b={0:4,1:8,2:10,8:7,31:14},left=E.hiddenCounts([],[]);g.board=g.board.map(function(p,i){return b[i]||0});g.up=g.board.map(function(p){return p?1:0});g.colors=[0,1];g.ply=9;Object.keys(b).forEach(function(i){left[b[i]]--});left.forEach(function(n,p){while(n-->0)g.dead.push(p)});E.play(g,0,{a:0,b:1});window.__run=g.run;localStorage.setItem(Object.keys(localStorage).filter(function(k){return /banqi/.test(k)&&/solo/.test(k)})[0]||"catmj-banqi-solo",JSON.stringify({g:g,level:"easy",ai:2}))})()');
      ok(await P.ev('__run') === 1, tag + '存檔停在連吃一半'); await P.go(); await P.open(); ok(await P.press('resume'), tag + '有「繼續上一局」'); var o = (await P.info()).v; ok(o && !o.chain && o.run < 0, tag + '改成一般玩法接著下', o);
    } else ok(await P.press('solo'), tag + '按得到「單人遊玩」');
    ok(await P.ev('Banqi.debug().who[1].name') === '張飛', tag + '電腦叫張飛');
    var reloaded = false, plies = 0, x = await until(async function () {
      var i = await P.info(); if (i.phase === 'over') return i; if (i.v) plies = i.v.ply;
      if (!reloaded && i.v && i.v.ply > 16) { // 中途重新整理，回來接著下
        reloaded = true; var before = (await P.info()).v; await P.go(); await P.open(); var r = await P.press('resume'), a = (await P.info()).v;
        ok(r && a.ply >= before.ply && !a.chain, tag + '重新整理後可以繼續上一局', [r, before.ply, a.ply]);
      }
      await P.ev('__T.step(true)'); return null;
    }, 60000);
    ok(x && x.v.over, tag + '從頭下到結束（' + plies + ' 步）', x || await P.info());
    var p = await until(async function () { var i = await P.info(); return /再玩一局/.test(i.panel) && i.panel; }); ok(!!p, tag + '顯示結果', p); if (p) console.log('     ' + p.replace(/\s+/g, ' ').slice(0, 60));
    await P.press('solo'); var n = await P.info(); ok(n.phase === 'playing' && n.v.ply <= 1, tag + '再玩一局');
    var tapAgain = function () { return P.ev('document.getElementById("bq-again").click(),document.getElementById("bq-again").innerText'); };
    await until(async function () { await P.ev('__T.step(true)'); return (await P.info()).v.ply >= 6; });
    var a0 = (await P.info()).v.ply; ok(await tapAgain() === '再按一次' && (await P.info()).v.ply >= a0, tag + '重新開始：下到一半第一下先問');
    ok(await until(function () { return P.ev('document.getElementById("bq-again").innerText==="重新開始"'); }, 6000), tag + '重新開始：沒再按就恢復'); await tapAgain(); await tapAgain(); n = await P.info(); ok(n.phase === 'playing' && n.v.ply <= 1 && !n.panel, tag + '重新開始：再按一次馬上下一盤', n);
    await P.ev('Banqi.debug().thinkNo;for(var z=0;z<6;z++){document.getElementById("bq-again").click()}'); await sleep(400); n = await P.info(); ok(n.v.ply <= 3 && n.phase === 'playing', tag + '重新開始：連按不會亂', n);
    await until(async function () { return (await P.info()).myTurn; }); await P.ev('document.getElementById("bq-hint").click()');
    ok(await until(function () { return P.ev('document.querySelectorAll(".bq-cell.hint").length'); }), tag + '提示會標出建議');
    await P.ev('document.getElementById("bq-menu").click()'); await P.press('resign'); await P.press('resign'); ok(await until(async function () { return /認輸/.test((await P.info()).panel); }), tag + '認輸');
    await P.press('hall'); n = await P.info(); ok(n.screen === 'hall', tag + '回大廳'); ok(!n.errs.length, tag + '沒有程式錯誤', n.errs);
  }));
}

/* ---------- 連線 ---------- */
async function net(phone) {
  var A = await phone('阿公'), B = await phone('阿嬤'), C = await phone('小孫'), all = [A, B, C], i;
  await A.press('rooms'); await A.press('create');
  await B.press('rooms'); ok(await until(function () { return B.press('join'); }), '連線：第二個人看得到房間、進得去');
  ok(await until(async function () { return (await B.info()).joined; }), '連線：進房成功'); ok(!/連吃/.test((await B.info()).panel + (await A.info()).panel), '連線：房間裡沒有連吃'); ok(!(await A.ev('document.getElementById("bq-again").offsetHeight')), '連線：沒有重新開始按鈕');
  await C.press('rooms'); await until(function () { return C.press('join'); }); await until(async function () { return (await A.info()).seats.length === 3; });
  await A.shot('room'); ok(await A.press('net-start'), '連線：房主開始');
  await until(async function () { return (await C.info()).phase === 'playing'; }); i = await Promise.all(all.map(function (p) { return p.info(); }));
  ok(i[0].me === 0 && i[1].me === 1 && i[2].me === -1, '連線：兩人下棋、第三人觀戰', i.map(function (x) { return x.me; }));
  async function same() { return until(async function () { var j = await Promise.all(all.map(function (p) { return p.info(); })); return j.every(function (x) { return x.v && JSON.stringify(x.v) === JSON.stringify(j[0].v); }); }, 4000); }
  async function playTo(ply, ms) { return until(async function () { for (var p of [A, B]) await p.ev('__T.step(true)'); var x = await A.info(); return x.phase === 'over' || x.v.ply >= ply; }, ms || 25000); }
  await playTo(12); ok(await same(), '連線：三支手機盤面一樣'); await C.shot('watch');
  await B.go(); await B.open(); await B.press('rooms'); await until(function () { return B.press('join'); });
  ok(await until(async function () { var x = await B.info(); return x.phase === 'playing' && x.me === 1; }), '連線：客人重新整理後回到原本的位子', await B.info()); await playTo(24); ok(await same(), '連線：回來後接著下，盤面一樣');
  var ply = (await A.info()).v.ply; await A.go(); await A.open(); ok(await A.press('resume-net'), '連線：房主重新整理後有「回到剛剛的連線房間」');
  await until(async function () { return (await A.info()).seats.join() === '阿公,阿嬤,小孫'; }); ok((await A.info()).v.ply === ply && await same(), '連線：房主回來，盤面沒變'); await playTo(34); ok(await same(), '連線：房主回來後能繼續下');
  await B.ev('__T.net(false)'); ok(await until(async function () { return (await A.info()).abort; }, 6000), '連線：對方斷線會提示、可以按不等了'); await A.shot('offline');
  await B.ev('__T.net(true)'); ok(await until(async function () { return !(await A.info()).abort; }, 6000), '連線：對方回來就恢復');
  await A.ev('__T.net(false)'); ok(await until(async function () { return /房主斷線/.test((await B.info()).status); }, 6000), '連線：房主斷線，客人看得到提示'); await A.ev('__T.net(true)');
  ok(await until(async function () { return !/斷線/.test((await B.info()).status) && !/斷線/.test((await A.info()).status); }, 6000), '連線：房主回來就恢復', [await A.info(), await B.info()]);
  await playTo(9999, 60000); ok((await A.info()).phase === 'over' && await same(), '連線：下到結束，三支手機結果一樣');
  ok(await until(async function () { return /再玩一局/.test((await A.info()).panel) && /房主按開始/.test((await B.info()).panel); }), '連線：顯示結果、等房主開下一局'); await B.shot('net-over');
  for (var q of all) { var f = await q.ev('__T.fit()'); ok(f && !f.err && !f.bad.length, '連線：結束時 ' + q.name + ' 的版面正常', f.bad || f); }
  ok(await B.press('back'), '連線：可以換下一位上場'); await until(async function () { return (await A.info()).seats.join() === '阿公,小孫,阿嬤'; }); await A.press('net-start');
  ok(await until(async function () { var c = await C.info(), b = await B.info(); return c.phase === 'playing' && c.me === 1 && b.me === -1 && !c.v.chain; }), '連線：第二局換小孫上場、是一般玩法');
  await until(async function () { return (await A.info()).myTurn || (await C.info()).myTurn; }); await A.ev('document.getElementById("bq-menu").click()'); await A.shot('net-menu'); ok(/房主：我/.test((await A.info()).panel) && /離開（算輸，換別人當房主）/.test((await A.info()).panel), '連線：選單寫誰是房主、離開會換人', (await A.info()).panel); await A.press('close');
  await C.ev('document.getElementById("bq-menu").click()'); await C.press('hall'); ok(await until(async function () { return /離開了/.test((await A.info()).panel); }), '連線：下到一半離開算輸');
  await A.press('hall'); ok(await until(async function () { return await B.ev('BanqiNet.isHost()') === true && (await B.info()).net; }), '連線：房主離開，換阿嬤當房主，房間還在', await B.info());
  var leak = wire.filter(function (m) { try { var g = JSON.parse(m[1]); return g.game === 'banqi' && g.v && g.v.g && (g.v.g.board || g.v.g.up || g.v.b); } catch (e) { return false; } }).length, views = wire.filter(function (m) { return /"type":"view"/.test(m[1]) && /"cells"/.test(m[1]); }).length;
  ok(views > 30 && !leak, '連線：傳出去的資料沒有洩漏暗棋（檢查 ' + views + ' 則）');
  for (var p of all) { i = await p.info(); ok(!i.errs.length, '連線：' + p.name + ' 沒有程式錯誤', i.errs); }
}

/* ---------- 版面 ---------- */
async function views(phone, part) {
  var P = await phone('很長的名字測試看看', 390, 760, 1), list = [['iPhone 直', 393, 659], ['iPhone 直 115%', 342, 573], ['iPhone 主畫面 App', 393, 759], ['iPhone 主畫面 App 115%', 342, 660], ['小手機', 360, 560], ['小手機 115%', 320, 500], ['大手機', 440, 780],
    ['手機橫', 852, 345], ['手機橫 115%', 741, 300], ['小手機橫', 667, 320], ['iPad 直', 768, 954], ['iPad 橫', 1024, 698], ['iPad 直 115%', 668, 830], ['電腦', 1366, 768], ['iPad Air 2 全螢幕直', 768, 1004], ['iPad Air 2 全螢幕橫', 1024, 748], ['你的手機', 430, 880], ['你的手機 115%', 374, 765], ['你的手機 Safari', 430, 739], ['你的手機 Safari 115%', 374, 643]];
  list = list.filter(function (x, i) { return i % 4 === part; });
  await P.shot('ready'); await P.press('solo');
  // 擺一個資訊最多的盤面：雙方都吃了很多種棋、連吃中、快和局
  var setup = '(function(){var s=Banqi.debug(),E=BanqiEngine,g=E.newGame(0,null,true),keep={1:4,2:8,5:14,9:2,13:11,17:13,20:7,21:1,24:9,30:12};s.thinkNo=1e6;var all=[];for(var c=0;c<2;c++)for(var r=1;r<8;r++)for(var k=0;k<E.COUNT[r];k++)all.push(r+c*7);' +
    'g.board=g.board.map(function(){return 0});g.colors=[0,1];Object.keys(keep).forEach(function(i){g.board[i]=keep[i];g.up[i]=1;all.splice(all.indexOf(keep[i]),1)});[3,4,8,26].forEach(function(i,n){g.board[i]=all.splice(n*3,1)[0]});g.dead=all;g.run=RUN;g.quiet=QUIET;s.g=g;s.me=0;s.v=E.view(g);s.sel=1;s.phase="playing";document.getElementById("bq-panel").classList.add("hidden");' +
    'BanqiEngine;__show=0})()';
  for (var x of list) for (var run of [1, -1]) {
    await P.size(x[1], x[2]); await sleep(250); await P.ev(setup.replace('RUN', run).replace('QUIET', run < 0 ? 44 : 0)); await P.ev('document.querySelector(".bq-cell[data-i=\\"1\\"]").click()'); if (run < 0) await P.ev('document.querySelector(".bq-cell[data-i=\\"1\\"]").click()'); await P.ev('window.dispatchEvent(new Event("resize"))'); await sleep(120);
    var f = await P.ev('__T.fit()'); ok(f && !f.err && !f.bad.length, '版面 ' + x[0] + ' ' + x[1] + '×' + x[2] + (run > 0 ? ' 連吃中' : '') + '：棋子 ' + f.cell + '，棋盤佔畫面 ' + f.use + '%，' + f.how, f.bad || f);
    await P.shot('v-' + x[1] + 'x' + x[2] + (run > 0 ? '-run' : ''));
  }
  /* 連線的畫面：房主牌子、房主＋代打上下兩排（現在沒有代打，版面先備好）、觀戰的房主看到有人斷線 */
  await P.ev('window.__ha=__banqiBridge.hostAvatar;__banqiBridge.hostAvatar=function(s,y){return __ha(s,window.__tag>0,window.__tag>1)};(function(){var N=BanqiNet.state;N.mode="host";N.phase="playing";N.hostId="p0";N.who=N.seats=[{id:"p0",name:"很長的名字測試看看啊",avatar:"uncle",on:true},{id:"p1",name:"家裡最會下棋的阿公",avatar:"uncle",on:true}]})()');
  for (var y of list) for (var m of [['房主', 1, 0], ['房主代打', 2, 0], ['房主代打、觀戰斷線', 2, 1]]) {
    await P.size(y[1], y[2]); await P.ev(setup.replace('RUN', -1).replace('QUIET', 44)); await P.ev('window.__tag=' + m[1] + ';(function(){var s=Banqi.debug(),N=BanqiNet.state;s.net=true;s.who=N.who;s.me=' + (m[2] ? -1 : 0) + ';N.seats[1].on=' + !m[2] + '})();Banqi.debug().note="";window.dispatchEvent(new Event("resize"))'); await P.ev('Banqi.redraw()'); await sleep(150);
    f = await P.ev('__T.fit()'); ok(f && !f.err && !f.bad.length && await P.ev('document.querySelectorAll("#banqi .host-tag").length') === m[1] * 2, '牌子（' + m[0] + '）' + y[0] + ' ' + y[1] + '×' + y[2] + '：' + (f && f.how), f.bad || f); await P.shot('t-' + y[1] + 'x' + y[2] + '-' + m[1] + m[2]);
  }
  await P.ev('__banqiBridge.hostAvatar=__ha');
  var i = await P.info(); ok(!i.errs.length, '版面：沒有程式錯誤', i.errs);
}
/* ---------- 大廳的卡片 ---------- */
async function hall(phone) {
  var P = await phone('大廳', 393, 659, 1); await P.press('hall');
  for (var x of [[393, 659], [342, 573], [852, 345], [768, 954]]) {
    await P.size(x[0], x[1]); await sleep(250);
    var r = await P.ev('(function(){var o=["btn-enter-mahjong","btn-enter-big2","btn-enter-banqi","btn-enter-idiot2","btn-enter-stairs","btn-hall-leaderboard","btn-hall-chat"].map(function(i){var e=document.getElementById(i);e.scrollIntoView({block:"center"});var q=e.getBoundingClientRect(),t=document.elementFromPoint(q.left+q.width/2,q.top+q.height/2);return !!t&&(t===e||e.contains(t))});var c=document.querySelector(".hall-card").getBoundingClientRect(),z=document.getElementById("btn-hall-chat").getBoundingClientRect();o.push(z.bottom<=c.bottom&&z.right<=c.right);document.getElementById("btn-enter-banqi").scrollIntoView({block:"center"});return o})()');
    ok(Array.isArray(r) && r.every(Boolean), '大廳 ' + x.join('×') + '：每個遊戲都捲得到、按得到', r); await P.shot('hall-' + x[0]);
  }
}
if (require.main === module) main().catch(function (e) { console.error(e); process.exit(1); });
else module.exports = { main: main, sleep: sleep, until: until };
