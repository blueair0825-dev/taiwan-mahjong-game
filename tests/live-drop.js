#!/usr/bin/env node
/* 即時遊戲（砰砰大作戰、下樓梯）的斷線測試：先暫停等人、說清楚是誰、回來接著玩。
   用法：node tests/live-drop.js bang｜stairs guest｜host｜link｜gone｜storm    NORTC=1 沒有手機直連    SHOTS=資料夾    SEED=數字 重演 storm
   連線是本機假的，碰不到家人的大廳。角色不會自己死掉，只測連線。 */
'use strict';
var T = require('./banqi-online.js'), S = require('./storm.js'), sleep = T.sleep, until = T.until, bad = 0, GAME = process.argv[2], WHAT = process.argv[3] || 'guest', B = GAME === 'bang', NET = B ? 'BangNet' : 'StairsNet', AT = B ? 'bg' : 'st';
function ok(c, n, m) { console.log((c ? '  ✓ ' : '  ✗ ') + n + (c || m == null ? '' : ' — ' + JSON.stringify(m).slice(0, 900))); if (!c) bad++; return !!c; }
function helper() {
  if (window.__noRtc) { delete window.RTCPeerConnection; window.RTCPeerConnection = undefined; }
  /* __cut：手機直連看起來開著，其實送不出去也收不到 */
  if (window.RTCDataChannel) {
    var send = RTCDataChannel.prototype.send, d = Object.getOwnPropertyDescriptor(RTCDataChannel.prototype, 'onmessage'); window.__cut = 0; window.__bad = [];
    var dead = function (c) { return window.__cut && (window.__cut === 1 || window.__bad.indexOf(c) >= 0); };
    RTCDataChannel.prototype.send = function (x) { if (!dead(this)) return send.call(this, x); };
    Object.defineProperty(RTCDataChannel.prototype, 'onmessage', { configurable: true, get: d.get, set: function (f) { var c = this; (window.__chans = window.__chans || []).push(c); d.set.call(c, function (e) { if (!dead(c)) f.call(c, e); }); } });
  }
  var raf = window.requestAnimationFrame, held = null, dh = false; window.requestAnimationFrame = function (f) { if (held) { held.push(f); return 0; } return raf.call(window, f); };
  Object.defineProperty(document, 'hidden', { configurable: true, get: function () { return dh; } });
  window.__hide = function (on) { dh = on; if (on) held = []; else { var h = held; held = null; (h || []).forEach(function (f) { raf.call(window, f); }); } document.dispatchEvent(new Event('visibilitychange')); };
  /* 手機睡著：畫面、計時器、網路全部停住 */
  var si = window.setInterval, st = window.setTimeout, zz = null; window.setInterval = function (f, ms) { return si.call(window, function () { if (!zz) f(); }, ms); }; window.setTimeout = function (f, ms) { return st.call(window, function () { if (zz) zz.push(f); else if (typeof f === 'function') f(); }, ms); };
  window.__sleep = function (on) { if (on) { __hide(true); __off(true); zz = []; } else { var q = zz; zz = null; q.forEach(function (f) { f(); }); __hide(false); st.call(window, function () { __off(false); }, 400); } };
  window.__off = function (on) { window.__cut = on ? 1 : 0; window.__down = on ? 1 : 0; __T.net(!on); };
  window.addEventListener('DOMContentLoaded', function () {
    var E = window.BangEngine, X = window.StairsEngine;
    X.step = function (g, d) { g.time += 1 / 60; g.players.forEach(function (p, i) { if (!p.dead) p.x = Math.max(20, Math.min(g.size.w - 20, p.x + (d[i] || 0) * 2)); }); return g; };
    var s0 = E.step; E.step = function (g) { if (g.time > 20 && g.time < 21) g.time = 5; g.bombs = []; return s0.apply(E, arguments); };
  });
  window.__i = function () {
    var N = window[window.__NET].state, b = document.getElementById('live-hold'), g = window[window.__NET].active() && window[window.__NET].game(), h = document.getElementById('connecting-hint');
    return { phase: N.phase, me: N.me, round: N.round, say: b && !b.classList.contains('hidden') ? b.innerText.replace(/\n/g, ' ') : '', t: g ? g.time : -1, ps: g ? g.players.map(function (p) { return Math.round(p.x * 10) / 10 + (p.dead || p.alive === false ? '死' : '') + (p.ai || p.bot ? '電' : '') + (p.why || ''); }) : [], seats: N.seats.map(function (s) { return s.name + (s.on ? '' : '斷'); }), lost: N.lost, res: !!N.result, conn: h && !h.classList.contains('hidden'), errs: __T.info().errs };
  };
}
async function phone(mk, name) {
  var P = await mk(name, 390, 760, 1, true); await P.pre(S.inject); if (process.env.NORTC) await P.pre('window.__noRtc=1'); await P.pre('window.__NET="' + NET + '";(' + helper + ')()'); P.name = name;
  P.d = function () { return P.ev('__i()'); };
  P.tap = function (a) { return P.ev('(function(){var b=document.querySelector("#' + (B ? 'bang' : 'stairs') + ' [data-' + AT + '=\'' + a + '\']");if(!b||b.disabled)return false;b.click();return true})()'); };
  P.enter = async function () { await until(function () { return P.ev('__T.enter("' + name + '"),__mjPerf.state.screen==="hall"'); }, 9000); await P.ev('document.getElementById("btn-enter-' + GAME + '").click();0'); };
  P.home = async function () { return P.ev('(function(){var r=' + NET + '.rooms()[0];if(' + NET + '.state.joined)return true;if(!r||' + NET + '.active())return false;' + (B ? 'Bang' : 'Stairs') + '.joinRoom(r.roomId);return false})()'); };
  P.reload = async function () { await P.go(); await P.enter(); }; await P.go(); await P.enter(); return P;
}
function all(ps, f) { return Promise.all(ps.map(f)); }
async function room(mk, n) {
  var ps = await all(['媽媽', '阿公', '妹妹'].slice(0, n), function (x) { return phone(mk, x); }), A = ps[0];
  await A.tap('rooms'); await A.tap('create'); for (var P of ps.slice(1)) ok(await until(async function () { return await P.home() === true; }, 9000), P.name + ' 進了房間');
  if (B) while (await A.ev('BangNet.aiNow()') > 0) await A.ev('BangNet.setRoom({ai:0});0');
  if (!process.env.NORTC) await until(async function () { return (await all(ps.slice(1), function (p) { return p.ev(NET + '.linked(' + NET + '.state.hostId)'); })).every(Boolean); }, 9000);
  await A.tap(B ? 'start' : 'net-start'); ok(await until(async function () { return (await all(ps, function (p) { return p.d(); })).every(function (d) { return d.phase === 'playing' && d.t > 0.3 && !d.say; }); }, 9000), '開始玩', await all(ps, function (p) { return p.d(); })); return ps;
}
function says(P, re, ms, name) { return until(async function () { return re.test((await P.d()).say); }, ms).then(async function (x) { ok(x, name, await P.d()); }); }
/* 大家都在動、沒有人被算輸、沒有字擋著 */
async function goes(ps, name, ms) {
  var r = await until(async function () { var a = await all(ps, function (p) { return p.d(); }); if (!a.every(function (d) { return d.phase === 'playing' && !d.say && !d.conn; })) return false; await sleep(700); var b = await all(ps, function (p) { return p.d(); }); return b.every(function (d, i) { return d.t > a[i].t && Math.abs(d.t - b[0].t) < 1.5 && !/死|電|left/.test(d.ps.join()); }); }, ms || 9000);
  return ok(r, name, await all(ps, function (p) { return p.d(); }));
}
async function clean(ps) { for (var P of ps) { var d = await P.d(); ok(d.errs && !d.errs.length, P.name + ' 沒有程式錯誤', d.errs || d); } }
var run = {
  guest: async function (mk) {
    var ps = await room(mk, 3), A = ps[0], C = ps[1], D = ps[2], t;
    await C.ev('__off(true)'); await says(C, /連線不穩|你的連線斷了/, 5000, '斷網的人看得到自己連線有問題'); await says(C, /你的連線斷了/, 9000, '寫清楚是自己斷線，不怪房主');
    if (B) { ok(await until(async function () { return /電/.test((await A.d()).ps[1]); }, 9000), '砰砰：電腦先幫他玩'); var x = await A.d(), y = await D.d(); ok(!x.say && !y.say, '砰砰：別人不用停', [x, y]); }
    else { await says(A, /等 阿公 回來/, 5000, '房主看到等誰'); await says(D, /等 阿公 回來/, 3000, '其他人也看到等誰'); await A.shot('live-wait'); t = (await A.d()).t; await sleep(2500); ok((await A.d()).t === t, '真的停著等'); }
    await C.ev('__off(false)'); await goes(ps, '回來了，大家接著玩', 15000);
    /* 重新整理 */
    await C.reload(); if (!B) await says(D, /等 阿公 回來/, 4000, '重新整理：其他人停下來等'); ok(await until(async function () { return await C.home() === true; }, 9000), '重新整理後進得了房間'); await goes(ps, '重新整理回來，還是原本的角色', 15000); ok((await C.d()).me === 1, '位子沒變'); await clean(ps);
  },
  host: async function (mk) {
    var ps = await room(mk, 3), A = ps[0], C = ps[1], t;
    await A.ev('__hide(true)'); await says(C, /房主切出去了/, 9000, '房主切出去，客人看得到'); await C.shot('live-hostout'); await sleep(3000); await A.ev('__hide(false)'); await goes(ps, '房主回來，接著玩', 12000);
    await A.ev('__sleep(true)'); await says(C, /房主斷線了/, 10000, '房主手機睡著，客人看得到'); await A.ev('__sleep(false)'); await goes(ps, '房主醒來，接著玩', 12000);
    await A.ev('__off(true)'); await says(A, /你的連線斷了/, 14000, '房主斷網，房主看到是自己斷線'); await says(C, /房主斷線了/, 9000, '客人看到房主斷線'); t = (await A.d()).t; await sleep(9000); ok((await A.d()).t === t && (await A.d()).phase === 'playing', '房主斷網十幾秒，停著等、沒有把大家算輸', await A.d());
    await A.ev('__off(false)'); await goes(ps, '房主連回來，接著玩', 15000); await clean(ps);
  },
  link: async function (mk) {
    var ps = await room(mk, 3), A = ps[0], C = ps[1];
    if (!process.env.NORTC) { // 換網路：直連看起來開著，其實死了
      await C.ev('__bad=(window.__chans||[]).slice();__cut=2;0'); await sleep(4000); await goes(ps, '換網路，直連斷了，改走備用線路接著玩', 9000); ok(await until(function () { return C.ev('__chans.length>__bad.length&&' + NET + '.linked(' + NET + '.state.hostId)'); }, 25000), '直連自己重新接上'); await C.ev('__cut=0;0');
    }
    for (var m of [1, 2]) for (var P of [C, A]) { // 連著卻收不到
      await all(ps, function (p) { return p.ev('__cut=1;0'); }); await P.ev('__mute=' + m); ok(await until(async function () { return (await P.d()).say || await P.ev('__mute') === 0; }, 9000), P.name + ' 收不到消息 ' + m + '：有發現');
      ok(await until(async function () { return await P.ev('__mute') === 0; }, 25000), '自己修好'); await all(ps, function (p) { return p.ev('__cut=0;0'); }); await until(async function () { return !/電/.test((await A.d()).ps.join()); }, 5000); await goes(ps, '修好後接著玩', 20000);
    }
    await clean(ps);
  },
  gone: async function (mk) {
    var ps = await room(mk, 3), A = ps[0], C = ps[1], D = ps[2]; await C.ev('__off(true)');
    if (B) await until(async function () { return /電/.test((await A.d()).ps[1]); }, 9000); else ok(await until(async function () { return /left/.test((await A.d()).ps[1]); }, 32000), '等太久沒回來，算出局', await A.d());
    ok(await until(async function () { var a = await D.d(); await sleep(500); return !a.say && (await D.d()).t > a.t; }, 6000), '其他人繼續玩', await D.d()); await sleep(2000);
    await C.ev('__off(false)'); ok(await until(async function () { var a = await C.d(); return a.phase === 'playing' && !a.say && (!B || !/電/.test(a.ps[1])); }, 15000), B ? '回來把角色拿回來' : '回來可以看大家玩', await C.d());
    await A.ev('dispatchEvent(new PageTransitionEvent("pagehide"));0'); await sleep(200); await A.send('Page.navigate', { url: 'about:blank' }); ok( // 假連線會攢一下才送，先等它送出去
      await until(async function () { var d = await D.d(); return d.phase === 'over' || !d.round; }, 9000), '房主關掉遊戲，馬上告訴大家', await D.d()); await clean([D, C]);
  },
  storm: async function (mk) {
    var ps = await room(mk, 3), seed = Number(process.env.SEED) || Math.floor(Math.random() * 1e6), x = seed, log = [], t0 = Date.now(); function rnd() { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; }
    ps.forEach(function (p) { ['ev', 'send'].forEach(function (k) { var f = p[k]; p[k] = function (a, b) { return Promise.race([f(a, b), sleep(5000).then(function () { return { err: '沒回話' }; })]); }; }); });
    async function one(k) {
      var P = ps[k], r = rnd(), ms = 500 + rnd() * 7000, w;
      if (k && r < 0.2) { w = '重新整理'; await P.reload(); if (!await until(async function () { return await P.home() === true; }, 20000)) w += '（回不了房間）'; }
      else if (r < 0.45) { w = '斷網'; await P.ev('__off(true)'); await sleep(ms); await P.ev('__off(false)'); }
      else if (r < 0.65) { w = '切出去'; await P.ev('__hide(true)'); await sleep(ms); await P.ev('__hide(false)'); }
      else if (r < 0.8) { w = '睡著'; await P.ev('__sleep(true)'); await sleep(ms); await P.ev('__sleep(false)'); }
      else { w = '收不到消息'; await P.ev('__cut=1;__mute=' + (rnd() < 0.5 ? 1 : 2)); await until(async function () { return await P.ev('__mute') === 0; }, 20000); await P.ev('__cut=0;0'); }
      log.push(((Date.now() - t0) / 1000).toFixed(0) + ' ' + P.name + ' ' + w + ' ' + Math.round(ms / 1000));
    }
    var free = [0, 1, 2], jobs = []; while (Date.now() - t0 < 40000) { await sleep(500 + rnd() * 2500); if (!free.length) continue; (function (k) { free.splice(free.indexOf(k), 1); jobs.push(one(k).then(function () { free.push(k); })); })(free[Math.floor(rnd() * free.length)]); }
    await Promise.all(jobs); ok(log.length >= 5, '亂斷 ' + log.length + ' 次（編號 ' + seed + '）'); ok(!/回不了/.test(log.join()), '重新整理都回得了房間', log);
    await sleep(500); if (!await goes(ps, '停手後大家都接著玩、沒有人被算輸', 25000)) console.log('    ' + log.join('\n    ')); await clean(ps);
  }
};
T.main(run[WHAT]).then(function () { console.log(bad ? bad + ' 項有問題 ✗' : '全部通過 ✔'); process.exit(bad ? 1 : 0); }, function (e) { console.error(e); process.exit(1); });
