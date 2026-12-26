/* 搗亂測試的共用工具：整局玩到一半，隨機讓幾支模擬手機（包括房主）斷網、收不到房間消息、手機睡著、重新整理網頁（有網路和沒網路都有），再放回來。
   用法（在各遊戲的測試裡）：await P.pre(storm.inject)；var s = storm.start(手機們, 重新整理後怎麼按回房間)；…繼續玩…；await s.stop()。SEED=數字 可以重演同一種順序。 */
'use strict';
function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
/* 放進手機：__mute=1 重新登記房間就好、2 要整條重連才好 */
function inject() {
  var c0 = window.mqtt.connect; window.__mute = 0; window.__cutN = 0;
  window.mqtt.connect = function () {
    if (sessionStorage.__off) { delete sessionStorage.__off; window.__startOffline = 1; window.__down = 1; } // 沒網路時重新整理
    var c = c0.apply(this, arguments), on = c.on, sub = c.subscribe;
    c.on = function (k, f) { return on.call(c, k, k === 'message' ? function (t) { if (window.__mute && /\/(guest|tohost)/.test(t)) return; return f.apply(this, arguments); } : f); };
    c.subscribe = function (t) { if (window.__mute === 1 && /\/(guest|tohost)/.test(t)) window.__mute = 0; return sub.apply(c, arguments); };
    var st0 = c.stream; c.stream = { destroy: function () { if (st0 && !window.__mute) { st0.destroy(); return; } __cutN++; if (window.__mute === 2) window.__mute = 0; if (!c.connected) return; c.drop(); setTimeout(function () { if (!window.__down) c.go(); }, 2000); } }; return c;
  };
}
function start(ps, home, max) {
  var seed = Number(process.env.SEED) || Math.floor(Math.random() * 1e6), x = seed, log = [], on = true, t0 = Date.now(), busy = {};
  function rnd() { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; }
  async function one(k) {
    var P = ps[k], r = rnd(), ms = 400 + rnd() * 3600, what; busy[k] = 1; // 遊戲時間約 3～32 秒
    if (home && r < 0.25) {
      what = r < 0.12 ? '沒網路時重新整理' : '重新整理'; if (r < 0.12) await P.ev('__down=1;__T.net(false);sessionStorage.__off=1'); await P.reload(); if (r < 0.12) { await sleep(ms); await P.ev('__down=0;__T.net(true)'); }
      for (var t = Date.now(), ok = false; !ok && Date.now() - t < 15000;) { ok = await home(P, k) === true; if (!ok) await sleep(100); } if (!ok) what += '（回不了房間）';
    } else if (r < 0.5) { what = '斷網'; await P.ev('__down=1;__T.net(false)'); await sleep(ms); await P.ev('__down=0;__T.net(true)'); }
    else if (r < 0.8) { what = '收不到消息'; await P.ev('__mute=' + (rnd() < 0.5 ? 1 : 2)); ms = 0; }
    else { what = '睡著'; await P.send('Page.setWebLifecycleState', { state: 'frozen' }); await sleep(ms); await P.send('Page.setWebLifecycleState', { state: 'active' }); }
    log.push([((Date.now() - t0) / 1000).toFixed(1), (k ? '' : '房主 ') + P.name + ' ' + what + ' ' + Math.round(ms * 8 / 1000) + '秒']); busy[k] = 0;
  }
  var jobs = [], loop = (async function () { while (on && Date.now() - t0 < (max || 25000)) { await sleep(300 + rnd() * 1500); var k = Math.floor(rnd() * ps.length); if (on && !busy[k]) jobs.push(one(k)); } })();
  return { seed: seed, log: log, stop: async function () { on = false; await loop; await Promise.all(jobs); return log.length; } };
}
/* 搗亂 ms 毫秒，中間一直 play；停手後要能玩到結束，而且大家都恢復 */
async function test(o) {
  /* 手機重新整理的瞬間，問它的話會沒人回：等 5 秒就放棄，不要整個測試卡住 */
  o.ps.forEach(function (p) { var e = p.ev, send = p.send, cap = function (x) { return Promise.race([x, sleep(5000).then(function () { return { err: '沒回話' }; })]); }; p.ev = function (x) { return cap(e(x)); }; p.send = function (m, q) { return cap(send(m, q)); }; if (p.touch) { var h = p.touch; p.touch = function () { return cap(h.apply(p, arguments)); }; } });
  /* 模擬玩家本來一秒就玩完，斷不到線：按按鈕的動作大多先跳過，像真人一樣慢慢玩；停手後恢復正常 */
  var early = o.ms || 25000, fast = false; o.ps.forEach(function (p) { var d = p.do; p.do = function (f) { return !fast && !p.homing && Math.random() < (o.slow || 0.9) && /^(step|pick|own|click|guess|vote|tap|card)\(/.test(f) ? Promise.resolve(false) : d(f); }; });
  var s = start(o.ps, o.home && async function (p, k) { p.homing = 1; try { return await o.home(p, k); } finally { p.homing = 0; } }, early), t = Date.now(), done = null; done = await o.play(early); var n = await s.stop(); fast = true; o.ok(n >= 8, o.tag + '真的有斷到線（' + n + ' 次）', s.log); if (!done) done = await o.play(o.rest || 60000);
  o.ok(!!done, o.tag + '亂斷 ' + n + ' 次（編號 ' + s.seed + '），還是玩得完，' + Math.round((Date.now() - t) / 1000) + ' 秒', { state: await o.info(), log: s.log.slice(-12) });
  var lostOne = s.log.filter(function (l) { return /回不了/.test(l[1]); }); o.ok(!lostOne.length, o.tag + '重新整理 ' + s.log.filter(function (l) { return /重新整理/.test(l[1]); }).length + ' 次都回得了房間', lostOne);
  var back = false, i; for (i = 0; i < 100 && !back; i++) { back = (await Promise.all(o.ps.map(function (p) { return p.ev('!' + o.net + '.state.lost&&!__mute'); }))).every(function (v) { return v === true; }); if (!back) await sleep(100); }
  o.ok(back, o.tag + '停手後沒有人卡在斷線', await o.info()); return s;
}
module.exports = { inject: '(' + inject + ')()', start: start, test: test };
