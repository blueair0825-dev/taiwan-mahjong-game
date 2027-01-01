#!/usr/bin/env node
/* 真的用 Chrome 測：改版時重新下載多少、排行榜只補新的、舊資料搬家、沒網路也看得到。
   用法：node tests/update.js [排行榜備份.json]   不碰真的雲端。 */
'use strict';
var fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), zlib = require('zlib'), cp = require('child_process');
var ROOT = path.join(__dirname, '..'), CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe', bad = 0;
function ok(c, n, m) { console.log((c ? '  ✓ ' : '  ✗ ') + n + (c ? '' : ' — ' + JSON.stringify(m))); if (!c) bad++; }
function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
var V0 = fs.readFileSync(path.join(ROOT, 'version.txt'), 'utf8').trim(), V = V0, log = [], db, down = false;
function rec(i) { return { ts: 1.79e12 + i * 1000, game: 'big2', type: 'human', leave: false, players: [1, 2, 3, 4].map(function (r, k) { return { name: '人' + (k + i) % 6, human: true, avatar: 'cat', money: 0, points: 0, rank: r }; }) }; }
if (process.argv[2]) db = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
else { db = { 'stairs-config': { game: 'stairs-config' } }; for (var i = 0; i < 1500; i++) db['b2-' + i] = rec(i); }
var TYPE = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };
var srv = http.createServer(function (q, r) {
  if (down) { q.socket.destroy(); return; }
  var U = new URL(q.url, 'http://x'), u = decodeURIComponent(U.pathname), out;
  if (u.indexOf('/fb/') === 0) {
    var one = /matches\/([^/]+)\.json$/.exec(u), d = null;
    if (one) d = db[one[1]] || null;
    else if (/matches\.json$/.test(u)) {
      d = db;
      if (U.searchParams.get('shallow')) { d = {}; Object.keys(db).forEach(function (k) { d[k] = true; }); }
      else if (U.searchParams.get('orderBy')) { d = {}; Object.keys(db).forEach(function (k) { if (k >= 'stairs') d[k] = db[k]; }); }
    }
    out = Buffer.from(JSON.stringify(d)); log.push(['fb', u + U.search, out.length]); r.setHeader('content-type', 'application/json'); r.end(out); return;
  }
  var f = path.join(ROOT, u === '/' ? 'index.html' : u);
  if (f.indexOf(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); r.end(); return; }
  out = fs.readFileSync(f);
  if (/\.(html|js|css|txt)$/.test(f)) out = Buffer.from(out.toString().split(V0).join(V));
  if (u === '/' || u === '/index.html') out = Buffer.from(out.toString().replace(/<script src="https:[^>]*><\/script>/g, '').replace(/<link[^>]*https:[^>]*>/g, ''));
  if (/\.(html|js|css|txt|svg)$/.test(f)) { out = zlib.gzipSync(out); r.setHeader('content-encoding', 'gzip'); }
  log.push(['file', u, out.length]);
  r.setHeader('content-type', (TYPE[path.extname(f)] || 'text/plain') + ';charset=utf-8'); r.setHeader('cache-control', 'max-age=600'); r.end(out);
});
function sum(k) { return log.filter(function (x) { return x[0] === k; }).reduce(function (a, x) { return a + x[2]; }, 0); }
function kb(n) { return Math.round(n / 1024) + ' KB'; }
(async function () {
  await new Promise(function (d) { srv.listen(0, '127.0.0.1', d); });
  var base = 'http://localhost:' + srv.address().port + '/', prof = fs.mkdtempSync(path.join(os.tmpdir(), 'mj-upd-'));
  var ch = cp.spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + prof, '--no-first-run', '--mute-audio', '--disable-gpu', 'about:blank']);
  try {
    var pf = path.join(prof, 'DevToolsActivePort'); for (var n = 0; n < 100 && !fs.existsSync(pf); n++) await sleep(100); await sleep(200);
    var port = fs.readFileSync(pf, 'utf8').split('\n')[0], tabs = await (await fetch('http://127.0.0.1:' + port + '/json')).json();
    var ws = new WebSocket(tabs.filter(function (t) { return t.type === 'page'; })[0].webSocketDebuggerUrl), id = 0, wait = {}, errs = [];
    await new Promise(function (d) { ws.onopen = d; });
    ws.onmessage = function (e) { var m = JSON.parse(e.data); if (wait[m.id]) { wait[m.id](m.result || m); delete wait[m.id]; } else if (m.method === 'Runtime.exceptionThrown') errs.push((m.params.exceptionDetails.exception || {}).description || m.params.exceptionDetails.text); };
    var send = function (m, p) { return new Promise(function (d) { wait[++id] = d; ws.send(JSON.stringify({ id: id, method: m, params: p || {} })); }); };
    var ev = async function (s) { var r = await send('Runtime.evaluate', { expression: s, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails)); return r.result.value; };
    var until = async function (s) { for (var t = 0; t < 150; t++) { try { if (await ev(s)) return true; } catch (e) {} await sleep(100); } return false; };
    await send('Runtime.enable'); await send('Page.enable');
    await send('Page.addScriptToEvaluateOnNewDocument', { source: 'var __f=window.fetch.bind(window);window.fetch=function(u,o){u=String(u);var i=u.indexOf("firebasedatabase.app");return __f(i<0?u:"/fb"+u.slice(i+20),o)};' });
    var go = async function () { await send('Page.navigate', { url: base }); await until('document.readyState==="complete"&&!!window.MJLeaderboard'); };
    var count = 'Object.keys(MJLeaderboard.lbRaw()).length', N = Object.keys(db).length;
    var inDb = '(async function(){var d=await new Promise(function(r){var q=indexedDB.open("catmj-lb",1);q.onsuccess=function(){r(q.result)}});var n=await new Promise(function(r){var q=d.transaction("m").objectStore("m").count();q.onsuccess=function(){r(q.result)}});d.close();return n})()';
    var settled = async function (v) { return until('caches.has("family-hall-' + v + '").then(async function(h){var r=await navigator.serviceWorker.getRegistration();return h&&r&&r.active&&!r.installing&&!r.waiting&&r.active.state==="activated"})'); };
    await go(); ok(await settled(V), '第一次打開：離線檔案存好'); await sleep(500);
    console.log('    第一次下載 ' + kb(sum('file')));
    // 舊版手機：資料還在 localStorage
    var some = {}; Object.keys(db).slice(0, N - 5).forEach(function (k) { some[k] = db[k]; });
    await ev('new Promise(function(r){var q=indexedDB.open("catmj-lb",1);q.onsuccess=function(){var t=q.result.transaction("m","readwrite");t.objectStore("m").clear();t.oncomplete=function(){q.result.close();r()}}})');
    await ev('localStorage.setItem("catmj-lb-full-v1",String(Date.now()));localStorage.setItem("catmj-lb-cache-v1",' + JSON.stringify(JSON.stringify({ matches: some, fetchedAt: 1 })) + ')');
    await go(); ok(await until('localStorage.getItem("catmj-lb-cache-v1")===null'), '舊版的排行榜搬到新地方，舊的才刪');
    ok(await ev(inDb) === N - 5 && await ev(count) === N - 5, '搬過去一筆不少', [await ev(inDb), await ev(count), N]);
    log = []; ok(await ev('MJLeaderboard.lbFetch(true)') === true && await ev(count) === N, '更新：補上缺的 5 筆', await ev(count));
    var fb = log.filter(function (x) { return x[0] === 'fb'; });
    ok(!fb.some(function (x) { return /matches\.json$/.test(x[1]); }), '沒有整份重抓', fb.map(function (x) { return x[1]; }));
    console.log('    整份 ' + kb(JSON.stringify(db).length) + '，這次只下載 ' + kb(sum('fb')));
    var same = await ev('JSON.stringify(MJ.LB_BOARDS.map(function(k){return MJ.lbStandings(MJLeaderboard.lbMatches(),k)}))'), MJ = require('../engine.js'), L = MJ.lbMatchList(db);
    ok(same === JSON.stringify(MJ.LB_BOARDS.map(function (k) { return MJ.lbStandings(L, k); })), '每個榜的名次、分數跟整份重算完全一樣');
    // 改版
    log = []; V = '20991231-999'; await go(); ok(await settled(V), '換成新版'); await sleep(500);
    var big = require('../tools/asset-versions.js').ASSETS, again = log.filter(function (x) { return big.indexOf(x[1].slice(1)) >= 0; });
    ok(!again.length, '改版沒有重新下載大圖和聲音', again);
    console.log('    改版下載 ' + kb(sum('file')));
    await go(); ok(await ev('!!(window.TILES_DATA&&window.MJBirds&&window.MJDogs&&window.BoomArt&&window.AvalonArt)'), '圖都在', await ev('[!!window.TILES_DATA,!!window.MJBirds,!!window.MJDogs,!!window.BoomArt,!!window.AvalonArt]'));
    down = true; await go(); ok(await until(count + '===' + N), '沒網路打開：排行榜看得到'); ok(await ev('!!window.AvalonArt&&!!window.TILES_DATA'), '沒網路打開：圖都在');
    ok(await ev('StairsVoice.load(' + JSON.stringify(/stairs-cries\.js\?v=\w+/.exec(fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8'))[0]) + ')').catch(function (e) { return String(e); }) === true, '沒網路：下樓梯叫聲載得到');
    ok(!errs.length, '沒有程式錯誤', errs.slice(0, 3));
  } finally { ch.kill(); srv.close(); srv.closeAllConnections(); await sleep(500); try { fs.rmSync(prof, { recursive: true, force: true }); } catch (e) {} }
  console.log(bad ? '有 ' + bad + ' 項失敗' : '全部通過 ✔'); process.exit(bad ? 1 : 0);
})().catch(function (e) { console.error(e); process.exit(1); });
