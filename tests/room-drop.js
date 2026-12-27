#!/usr/bin/env node
/* 連線遊戲的斷線測試：自己收不到消息會說清楚、自動修好；房主斷網或手機睡著時倒數先停；螢幕不自動關。
   用法：node tests/room-drop.js boom｜spy｜draw｜sketch   SHOTS=資料夾 會存截圖。連線是本機假的，碰不到家人的大廳。時間加速 4 倍。 */
'use strict';
var T = require('./banqi-online.js'), WHAT = process.argv[2], bad = 0, until = T.until, sleep = T.sleep;
var G = { // net：房間；note：斷線提示；stage：玩到哪一步；due：把這一步的時間改成剩幾毫秒（遊戲時間）
  boom: { heir: 1, net: 'BoomNet', note: 'bm-title', panel: 'bm-panel', n: 3, stage: 'N.v.ply', due: 'N.due' },
  spy: { heir: 1, net: 'SpyNet', note: 'sp-foot', panel: 'sp-panel', n: 4, stage: 'N.v.ply', due: 'N.due' },
  draw: { heir: 1, net: 'DrawNet', note: 'dw-task', panel: 'dw-panel', n: 3, stage: 'N.phase+"/"+N.v.done.join()', due: 'N.deadline' },
  sketch: { heir: 1, net: 'SketchNet', note: 'sk-task', panel: 'sk-panel', n: 3, stage: 'N.phase+"/"+N.v.done.join()', due: 'N.deadline' },
  eleven: { net: 'ElevenNet', note: 'ev-msg', panel: 'ev-panel', n: 3, stage: 'N.v.ply', due: 'N.due' },
  bluff: { heir: 1, net: 'BluffNet', note: 'bl-foot', panel: 'bl-panel', n: 3, stage: 'N.v.ply', due: 'N.due' },
  eleven: { heir: 1, net: 'ElevenNet', note: 'ev-msg', panel: 'ev-panel', n: 3, stage: '[N.round,N.v.phase,N.v.ply].join()', due: 'N.due' },
  banqi: { heir: 1, net: 'BanqiNet', note: 'bq-status', panel: 'bq-panel', n: 3, stage: 'N.v.ply', due: '__free.x' }, // 沒有倒數
  avalon: { heir: 1, net: 'AvalonNet', note: 'av-foot', panel: 'av-panel', n: 3, stage: 'N.v.ply', due: '__free.x' }
}[WHAT];
if (!G) { console.error('要指定 boom、spy、draw 或 sketch'); process.exit(1); }
function ok(c, name, more) { console.log((c ? '  ✓ ' : '  ✗ ') + name + (c || more == null ? '' : ' — ' + JSON.stringify(more).slice(0, 700))); if (!c) bad++; return !!c; }
function helper() {
  var f0 = window.fetch, c0 = window.mqtt.connect; window.fetch = function (u, o) { return /firebasedatabase/.test(String(u)) ? Promise.reject(new Error('擋掉')) : f0.call(window, u, o); };
  window.__free = { get x() { return Infinity; }, set x(v) {} }; window.__deaf = 0; window.__cuts = 0; window.__wake = [];
  if (window.__noWake) Object.defineProperty(navigator, 'wakeLock', { value: undefined, configurable: true });
  else Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: function () { var h = []; __wake.push('要'); return Promise.resolve({ addEventListener: function (k, f) { h.push(f); }, release: function () { __wake.push('放'); h.forEach(function (f) { f(); }); } }); } } });
  window.mqtt.connect = function () {
    var c = c0.apply(this, arguments), on = c.on, sub = c.subscribe;
    /* __deaf：房間的消息都收不到，大廳的正常。1 重新登記就好，2 要整條重連才好 */
    c.on = function (k, f) { return on.call(c, k, k === 'message' ? function (t) { if (window.__deaf && /\/(guest|tohost)/.test(t)) return; return f.apply(this, arguments); } : f); };
    c.subscribe = function (t) { if (window.__deaf === 1 && /\/guest\//.test(t)) window.__deaf = 0; return sub.apply(c, arguments); };
    c.stream = { destroy: function () { __cuts++; if (window.__deaf === 2) window.__deaf = 0; c.drop(); setTimeout(function () { c.go(); }, 2000); } }; return c;
  };
}
function all(ps, f) { return Promise.all(ps.map(f)); }
async function phone(mk, name) {
  var P = await mk(name, 390, 700, 4, true); P.name = name; if (name === '阿公') await P.pre('window.__noWake=1'); await P.pre('(' + helper + ')()');
  await P.go(); await P.ev('__T.enter(' + JSON.stringify(name) + ')'); await until(function () { return P.ev('__mjPerf.state.screen==="hall"'); }, 9000); await P.ev('document.getElementById("btn-enter-' + WHAT + '").click()');
  P.x = function (code) { return P.ev('(function(){var NET=' + G.net + ',N=NET.state;return ' + code + '})()'); };
  P.note = function () { return P.ev('(function(){var e=document.getElementById("' + G.note + '");return e.offsetParent?e.dataset.lost||e.textContent:""})()'); };
  P.off = function () { return P.x('N.seats.filter(function(s){return !s.on}).map(function(s){return s.name})'); }; P.stage = function () { return P.x(G.stage); }; return P;
}
function says(P, re, ms) { return until(async function () { return re.test(String(await P.note())); }, ms || 7000); }
function calm(ps) { return until(async function () { return (await all(ps, async function (p) { return !await p.x('N.lost') && !/斷/.test(String(await p.note())); })).every(Boolean); }, 9000); }
async function fits(P, name) { var r = await P.ev('(function(){var e=document.getElementById("' + G.note + '"),q=e.getBoundingClientRect();var h=e.closest(".dw-head,.bm-head")||e,k=h.getBoundingClientRect(),n=h.nextElementSibling;while(n&&!n.offsetParent)n=n.nextElementSibling;return [e.scrollWidth-e.clientWidth,Math.round(q.left),Math.round(innerWidth-q.right),Math.round(k.bottom-q.bottom),e.scrollHeight-e.clientHeight,h===e?0:Math.round(n.getBoundingClientRect().top-k.bottom)]})()'); ok(Array.isArray(r) && r[0] <= 1 && r[1] >= 0 && r[2] >= 0 && r[3] >= -1 && r[4] <= 6 && r[5] >= 0, name + '，提示放得下', r); }
T.main(async function (mk) {
  var ps = await all(['阿公', '阿嬤', '爸爸', '媽媽'].slice(0, G.n), function (x) { return phone(mk, x); }), A = ps[0], B = ps[1], C = ps[2], s, t;
  var dw = WHAT === 'draw' || WHAT === 'sketch', tag = WHAT === 'banqi' ? 'bq' : 'dw', ui = dw || WHAT === 'banqi', btn = function (P, a) { return P.ev('(function(){var b=document.querySelector("#' + G.panel + ' [data-' + tag + '=' + a + ']");if(!b||b.disabled)return false;b.click();return true})()'); };
  if (tag === 'bq') await all(ps, function (p) { return btn(p, 'rooms'); }); if (ui) await btn(A, 'create'); else await A.x('NET.create()'); for (var k = 1; k < ps.length; k++) { await until(function () { return ui ? btn(ps[k], 'join') : ps[k].x('NET.rooms().length>0&&(NET.join(NET.rooms()[0]),true)'); }); await until(function () { return A.x('N.seats.length===' + (k + 1)); }); }
  await until(async function () { return (await all(ps, function (p) { return p.x('N.joined'); })).every(Boolean); });
  ok(/自動鎖定/.test(await A.ev('document.getElementById("' + G.panel + '").innerText')), '不支援不關螢幕的手機，會提醒房主'); await A.shot(WHAT + '-room'); ok(await B.ev('__wake.join("")') === '要', '進房間就不讓螢幕自動關', await B.ev('__wake.join("")'));
  await A.x('NET.start()'); ok(await until(async function () { return (await all(ps, function (p) { return p.x('N.phase!=="room"&&!!N.v'); })).every(Boolean); }), '開始玩'); await sleep(WHAT === 'boom' || WHAT === 'spy' ? 300 : 2000);
  // 一個人收不到房間消息
  for (k of [1, 2]) {
    await B.ev('(function(){var f=document.getElementById("' + G.note + '");window.__says=[];if(window.__mo)__mo.disconnect();window.__mo=new MutationObserver(function(){if(f.offsetParent)__says.push(f.dataset.lost||f.textContent)});__mo.observe(f,{attributes:true,childList:true,characterData:true,subtree:true})})();__cuts=0;__deaf=' + k);
    ok(await until(async function () { return /你的連線斷了/.test(await B.ev('__says.join()')); }, 7000) && !/房主斷/.test(await B.ev('__says.join()')), '（收不到房間消息 ' + k + '）寫自己斷線，不怪房主', await B.ev('__says.join()')); if (k === 2) { await B.shot(WHAT + '-me'); if (/斷/.test(String(await B.note()))) await fits(B, '自己斷線'); }
    ok(await until(async function () { return !await B.ev('__deaf') && !await B.x('N.lost'); }, 9000), k === 1 ? '重新登記房間就修好' : '整條重連修好'); ok(await B.ev('__cuts') === k - 1, '該不該整條重連是對的', await B.ev('__cuts'));
    ok(await until(async function () { return await A.stage() === await B.stage(); }), '修好後跟房主同步', [await A.stage(), await B.stage()]); ok(await calm([A, C]), '其他人沒有亂說斷線');
  }
  // 真的有人斷網
  await C.ev('__T.net(false)'); ok(await says(C, /你的連線斷了/), '網路斷的人看到自己斷線'); ok(await until(async function () { return (await A.off()).join() === '爸爸'; }, 9000), '房主看得到誰斷線', await A.off()); await C.ev('__T.net(true)'); ok(await until(async function () { return !(await A.off()).length; }) && await calm(ps), '回來就恢復');
  // 房主斷網：倒數先停
  await A.x('(' + G.due + '=Date.now()+30000,1)'); s = await A.stage(); await A.ev('__T.net(false)'); ok(await says(A, /你的連線斷了/), '房主斷網，房主看到自己斷線'); await A.shot(WHAT + '-boss'); await fits(A, '房主斷線'); ok(await says(B, /房主斷線了/, 9000), '真的是房主斷線，才寫房主斷線', await B.note()); await fits(B, '別人看到房主斷線');
  await sleep(G.heir ? 7500 : 17000); /* 會換房主的遊戲：不要超過 60 秒 */ ok(await A.stage() === s && !(await A.off()).length, '房主斷網超過倒數時間，沒有跳過任何人', [s, await A.stage(), await A.off()]); t = await A.x('N.lost'); ok(t === 'me', '還沒連回來前一直寫斷線', t);
  await A.ev('__T.net(true)'); ok(await calm(ps) && !(await A.off()).length && await until(async function () { return await A.x(G.due + '>Date.now()') === true && await A.stage() === await B.stage(); }), '房主回來，大家恢復、接著倒數', [await A.x(G.due + '-Date.now()'), await A.stage(), await B.stage()]);
  // 房主收不到大家的消息：大家其實都在，不能把人當成離開、不能自己跳過；要一直修到好
  await sleep(600); await A.x('(' + G.due + '=Date.now()+20000,1)'); s = await A.stage(); await A.ev('__cuts=0;__deaf=2'); ok(await says(A, /聯絡不到大家|你的連線斷了/), '房主收不到大家的消息，會寫聯絡不到大家', await A.note()); await fits(A, '聯絡不到大家');
  ok(await until(async function () { return !await A.ev('__deaf'); }, 12000) && await calm(ps), '房主自己修好', [await A.ev('__deaf'), await A.note()]); ok(await A.stage() === s && !(await A.off()).length, '沒有把大家當成離開、沒有跳過', [s, await A.stage(), await A.off()]);
  // 斷線的原因中途變了（自己斷線 → 聯絡不到大家 → 好了），倒數不能不見
  await A.x('(' + G.due + '=Date.now()+20000,1)'); await A.ev('__T.net(false)'); await says(A, /你的連線斷了/); await A.ev('__deaf=2;__T.net(true)'); ok(await until(async function () { return !await A.ev('__deaf'); }, 12000) && await calm(ps), '斷線原因變了也修得好', await A.note());
  ok(await until(async function () { return await A.x(G.due + '>Date.now()') === true; }, 3000), '倒數還在', [await A.x(G.due + '-Date.now()'), await A.stage()]);
  // 房主手機睡著
  await sleep(600); s = await A.stage(); await A.send('Page.setWebLifecycleState', { state: 'frozen' }); ok(await says(B, /房主斷線了/, 9000), '房主手機睡著，寫房主斷線'); await sleep(G.heir ? 7500 : 17000); /* 會換房主的遊戲：不要超過 60 秒 */ await A.send('Page.setWebLifecycleState', { state: 'active' }); await sleep(400);
  t = await A.stage(); ok(t === s && !(await A.off()).length, '剛醒來不會跳過、不會說大家斷線', [s, t, await A.off()]); ok(await calm(ps) && await until(async function () { return await A.stage() === await B.stage(); }), '醒來就恢復');
  await B.x('NET.leave()'); ok(await until(async function () { return /放$/.test(await B.ev('__wake.join("")')); }), '離開後螢幕恢復會自動關');
  for (var p of ps) { var e = await p.ev('window.__errs||[]'); ok(!e.length, p.name + ' 沒有程式錯誤', e); }
  console.log(bad ? '有 ' + bad + ' 項失敗 ✗' : '全部通過 ✔'); process.exit(bad ? 1 : 0);
}).catch(function (e) { console.error(e); process.exit(1); });
