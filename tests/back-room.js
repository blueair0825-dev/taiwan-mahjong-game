#!/usr/bin/env node
/* 大廳「回去繼續玩」：重新整理、把遊戲滑掉再打開，一進大廳就看得到剛剛那間房，按一下就回去。
   用法：node tests/back-room.js mahjong｜big2｜idiot2｜banqi｜draw｜sketch｜tale｜spy｜avalon｜bluff｜eleven｜boom｜stairs｜bang   （SHOTS=資料夾 會拍照）
         node tests/back-room.js views      各種螢幕的版面
   假連線、假手機，碰不到家人的大廳。時間加速 6 倍。 */
'use strict';
var T = require('./banqi-online.js'), MODE = process.argv[2] || 'banqi', G = MODE === 'lost' ? 'stairs' : MODE, bad = 0, until = T.until, sleep = T.sleep;
var NET = { banqi: 'BanqiNet', draw: 'DrawNet', sketch: 'SketchNet', tale: 'TaleNet', spy: 'SpyNet', avalon: 'AvalonNet', bluff: 'BluffNet', eleven: 'ElevenNet', boom: 'BoomNet', stairs: 'StairsNet', bang: 'BangNet' }[G];
var LIVE = G === 'stairs' || G === 'bang', TABLE = !NET, N = { draw: 3, sketch: 3, tale: 3, spy: 4 }[G] || 2;
function ok(c, name, more) { console.log((c ? '  ✓ ' : '  ✗ ') + G + '：' + name + (c || more == null ? '' : ' — ' + JSON.stringify(more).slice(0, 600))); if (!c) bad++; return !!c; }
function helper() {
  window.__where = function (g, net) { // 我在哪：{ on 真的在房間裡, id, host, live 開打了, n 房裡幾個真人, ply }
    if (net) { var s = window[net].state; return { on: !!s.mode && s.joined, id: s.token, host: s.mode === 'host', live: s.phase !== 'room' && s.phase !== 'over' && !!s.phase, n: s.seats.filter(function (x) { return x.on; }).length, ply: s.v && s.v.ply, name: s.roomName, rev: s.rev }; }
    if (g === 'mahjong') { s = __mjPerf.state; return { on: !!s.mode && (s.mode === 'host' || !!s.guestWelcomed), id: s.token, host: s.mode === 'host', live: !!s.view, n: s.lobbySeats.filter(function (x) { return x && x.connected; }).length, name: s.roomName }; }
    s = Big2._state; return { on: !!s.active && (s.mode === 'host' || !!s.view), id: s.token, host: s.mode === 'host', live: (s.mode === 'host' ? s.phase : s.view && s.view.phase) === 'playing', n: (s.mode === 'host' ? s.seats : s.view && s.view.seats || []).filter(function (x) { return x && !x.ai && x.connected !== false; }).length, name: s.roomName };
  };
  window.__card = function () { var e = document.getElementById('hall-again'); if (!e.offsetParent && !e.offsetHeight) return ''; return e.innerText.replace(/\s+/g, ' '); };
  window.__tap = function (k) { var b = document.querySelector('#hall-again [data-again=' + k + ']'); if (!b || b.disabled || !b.offsetHeight) return false; b.click(); return true; };
}
function all(ps, f) { return Promise.all(ps.map(f)); }
async function phone(mk, name) {
  var P = await mk(name, 390, 760, 6, true); P.name = name; await P.pre('(' + helper + ')()'); await P.go(); await P.ev('__T.enter(' + JSON.stringify(name) + ')'); await hall(P);
  P.w = function () { return P.ev('__where(' + JSON.stringify(G) + ',' + JSON.stringify(NET || '') + ')'); }; P.card = function () { return P.ev('__card()'); }; P.tap = function (k) { return P.ev('__tap("' + k + '")'); };
  P.kill = function () { return P.send('Page.navigate', { url: 'about:blank' }); }; return P;
}
function hall(P) { return until(function () { return P.ev('__mjPerf.state.screen==="hall"'); }, 9000); }
async function back(P, tag) { // 重新整理後：大廳有卡片 → 按下去
  ok(await hall(P), tag + '，回到大廳'); var c = await until(async function () { return await P.ev('!!document.querySelector("#hall-again [data-again=go]:not([disabled])")') && P.card(); }, 9000);
  ok(c && /你剛剛在玩/.test(c) && /房間/.test(c), tag + '，大廳有卡片寫哪一間', c || await P.card()); var top = await P.ev('(function(){var q=document.getElementById("hall-again").getBoundingClientRect();return q.top>=0&&q.bottom<=innerHeight})()'); ok(top, tag + '，不用捲就看得到');
  await P.shot('back-' + G + '-' + P.name); ok(await P.tap('go'), tag + '，按得到'); return c;
}
function inRoom(P, id, live) { return until(async function () { var w = await P.w(); return w.on && w.id === id && (live == null || w.live === live) && w; }, 12000); }
async function room(ps) {
  var A = ps[0]; await A.ev('document.getElementById("btn-enter-' + G + '").click()'); await sleep(300);
  if (TABLE) await A.ev('document.getElementById("btn-hall-' + (G === 'mahjong' ? '' : G + '-') + 'create").click()');
  else await A.ev('window[' + JSON.stringify({ banqi: 'Banqi', draw: 'DrawGame', sketch: 'SketchGame', tale: 'Tale', spy: 'Spy', avalon: 'Avalon', bluff: 'Bluff', eleven: 'Eleven', boom: 'Boom', stairs: 'Stairs', bang: 'Bang' }[G]) + '].back(false)');
  await all(ps.slice(1), async function (p) { await until(function () { return p.ev('!!document.querySelector("#hall-hot [data-hot=' + G + ']")'); }, 9000); await p.ev('document.querySelector("#hall-hot [data-hot=' + G + ']").click()'); });
  var w = await until(async function () { var x = await A.w(); return x.n === ps.length && x; }, 9000); ok(w, '大家都進房間', await A.w()); return (await A.w()).id;
}
async function views(mk) {
  var P = await mk('阿公', 390, 760, 1, true); await P.pre('(' + helper + ')()'); await P.go(); await P.ev('__T.enter("阿公")'); await hall(P);
  for (var kind of ['go', 'long', 'reopen', 'seek']) for (var x of [[320, 454], [342, 573], [326, 560], [374, 765], [390, 700], [430, 880], [667, 331], [852, 345], [768, 954], [1180, 750]]) for (var v of ['games', 'mahjong']) {
    await P.size(x[0], x[1]);
    await P.ev(`(function(){var s=__mjPerf.state,k=${JSON.stringify(kind)},live=k==='go'||k==='long',id='ab'.repeat(12);s.hallRooms={};if(live)s.hallRooms[id]={type:"room",game:"mahjong",roomId:id,name:"房",hostClientId:"m",hostName:"媽媽",humans:3,status:"playing",ts:Date.now()+1e7};
      localStorage.setItem('catmj-back',JSON.stringify({g:k==='reopen'?'bang':k==='seek'?'idiot2':'mahjong',id:id,name:k==='long'?'超級無敵長的名字十六個字的房間名':'媽媽的房間',host:k==='reopen',live:true,me:s.clientId,ts:Date.now()+(k==='seek'?0:0)}));MJHall.setHallView(${JSON.stringify(v)});document.getElementById('hall').scrollTop=0;})()`);
    await sleep(120); if (kind === 'seek') await P.ev('0');
    var r = await P.ev(`(function(){var b=document.getElementById('hall-again'),H=document.getElementById('hall'),o=[],q=b.getBoundingClientRect();if(!q.height)return ['沒有卡片'];
      if(q.left<0||q.right>innerWidth||q.top<0||q.bottom>innerHeight)o.push('卡片超出畫面 '+[q.left,q.top,q.right,q.bottom].map(Math.round));
      [].forEach.call(b.querySelectorAll('button,b,strong,span,p'),function(e){var r=e.getBoundingClientRect();if(r.left<q.left-1||r.right>q.right+1||r.bottom>q.bottom+1||e.scrollWidth>e.clientWidth+2&&e.clientWidth)o.push('字超出 '+e.textContent)});
      [].forEach.call(b.querySelectorAll('button'),function(e){var r=e.getBoundingClientRect(),t=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);if(t!==e)o.push('按不到 '+e.textContent);if(r.height<44)o.push('太小 '+r.height)});
      var c=document.querySelector('.hall-card').getBoundingClientRect();if(c.top<q.bottom-1)o.push('蓋到大廳');var sw=H.scrollWidth;b.style.display='none';if(sw>H.scrollWidth)o.push('卡片讓畫面左右會動');b.style.display='';
      H.scrollTop=99999;var z=document.querySelector('.hall-card').getBoundingClientRect();if(z.bottom>innerHeight+2)o.push('大廳捲不到底 '+Math.round(z.bottom));H.scrollTop=0;return o})()`);
    ok(Array.isArray(r) && !r.length, kind + ' ' + v + ' ' + x.join('×'), r); if (v === 'games' || kind === 'go') await P.shot('v-' + kind + '-' + v + '-' + x.join('x'));
  }
}
async function run(mk) {
  var ps = await all(['媽媽', '阿公', '阿嬤', '爸爸'].slice(0, N), function (n) { return phone(mk, n); }), A = ps[0], B = ps[1], w, c, id;
  ok(!await A.card() && !await B.card(), '沒玩過，沒有卡片'); id = await room(ps); ok(!await B.card(), '在房間裡時沒有卡片');
  // 還沒開始
  await B.go(); await back(B, '等待中，客人重新整理'); ok(await inRoom(B, id), '客人回到同一間', await B.w());
  if (!TABLE) { await A.go(); await back(A, '等待中，房主重新整理'); ok(await inRoom(A, id), '房主回到同一間', await A.w()); ok(await until(async function () { return (await A.w()).host && (await A.w()).n === N; }, 9000), '還是房主，客人都還在', await A.w()); }
  // 開打
  if (G === 'mahjong') await A.ev('document.getElementById("btn-start-match").click()'); else if (TABLE) await A.ev('document.getElementById("b2-btn-start").click()'); else await A.ev(NET + '.start()');
  ok(await until(async function () { return (await all(ps, function (p) { return p.w(); })).every(function (x) { return x.live; }); }, 15000), '開始玩', await all(ps, function (p) { return p.w(); })); await sleep(700);
  await B.kill(); await sleep(400); await B.go(); await back(B, '玩到一半，客人滑掉再打開'); ok(await inRoom(B, id, true), '客人接著玩', await B.w());
  if (LIVE) { // 即時遊戲：房主的那局救不回來，房間可以重開
    await A.go(); c = await back(A, '玩到一半，房主重新整理'); ok(/沒有留下來/.test(c), '有說那局沒了', c); ok(await inRoom(A, id, false), '同一間房重開', await A.w());
  } else { await A.kill(); await sleep(TABLE ? 1500 : 400); await A.go(); await back(A, '玩到一半，房主滑掉再打開'); ok(await inRoom(A, id, true), '房主接著玩', await A.w());
    ok(await until(async function () { var x = await all(ps, function (p) { return p.w(); }); return x.every(function (y) { return y.live && y.id === id; }) && x.filter(function (y) { return y.host; }).length === 1; }, 9000), '大家在同一局、只有一個房主', await all(ps, function (p) { return p.w(); })); }
  // 不玩了
  await B.go(); if (await hall(B) && !LIVE) { ok(await until(function () { return B.tap('no'); }, 9000), '有「不玩了」'); await sleep(80); ok(/再按一次/.test(await B.card()), '先問一次', await B.card()); await B.tap('no'); await sleep(500); ok(!await B.card(), '按了就不見', await B.card()); await B.go(); await hall(B); await sleep(1200); ok(!await B.card(), '再重新整理也不會出現'); }
  // 房主滑掉後不玩了：房間要關掉，其他人不用一直等
  if (G === 'bluff' || G === 'boom' || G === 'spy' || G === 'avalon' || G === 'banqi' || G === 'eleven' || G === 'draw' || G === 'sketch' || G === 'tale') { await A.go(); await hall(A); ok(await until(function () { return A.tap('no'); }, 9000), '房主也有「不玩了」'); await A.tap('no'); ok(!await A.card(), '房主的卡片不見'); } // 會換房主的遊戲：房間不關，交給別人（tests/heir.js 有測）
  else if (!TABLE && !LIVE) { await A.go(); await hall(A); ok(await until(function () { return A.tap('no'); }, 9000), '房主也有「不玩了」'); await A.tap('no'); if (N > 2) ok(await until(async function () { return !(await ps[2].w()).on; }, 4000), '房間關掉，其他人馬上知道', await ps[2].w()); ok(!await A.card(), '房主的卡片不見'); }
  // 自己按離開
  for (var p of ps) { await p.go(); await hall(p); await p.ev('localStorage.removeItem("catmj-back")'); await p.go(); await hall(p); }
  if (TABLE) await sleep(2500); // 等前一間的廣告過期
  await A.ev(TABLE ? 'document.getElementById("btn-enter-' + G + '").click(),document.getElementById("btn-hall-' + (G === 'mahjong' ? '' : G + '-') + 'create").click()' : NET + '.create()'); await sleep(600); ok(await A.ev('!!localStorage.getItem("catmj-back")'), '開房間就記住');
  if (NET) await A.ev(NET + '.leave()'); else await A.ev(G === 'mahjong' ? 'document.getElementById("btn-leave-lobby").click(),(document.getElementById("btn-home-confirm-yes")||{click:function(){}}).click()' : 'document.getElementById("b2-btn-lobby-leave").click(),(document.getElementById("btn-home-confirm-yes")||{click:function(){}}).click()'); await sleep(700);
  ok(!await A.ev('localStorage.getItem("catmj-back")'), '自己按離開，不會再問', await A.w());
  for (p of ps) { var e = await p.ev('window.__errs||[]'); ok(!e.length, p.name + ' 沒有程式錯誤', e); }
}
/* 房主不見太久，大家被送回大廳；房主回來後，大家也看得到卡片 */
async function lost(mk) {
  var ps = await all(['媽媽', '阿公'], function (n) { return phone(mk, n); }), A = ps[0], B = ps[1], id = await room(ps);
  await A.kill(); ok(await until(async function () { return !(await B.w()).on; }, 12000), '房主一直沒回來，客人不會卡著'); await B.ev('__mjPerf.state.screen==="hall"||(function(){var r=document.querySelector("#stairs [data-st=ready]");if(r&&!document.querySelector("#stairs [data-st=hall]"))r.click();document.querySelector("#stairs [data-st=hall]").click()})()'); await sleep(2500); ok(!await B.card(), '房間還沒回來，沒有卡片', await B.card());
  await A.go(); await back(A, '房主回來'); ok(await inRoom(A, id), '房主接回'); await back(B, '房主回來後，客人'); ok(await inRoom(B, id), '客人也回去了');
}
T.main(MODE === 'views' ? views : MODE === 'lost' ? lost : run).then(function () { console.log(bad ? '有 ' + bad + ' 項失敗 ✗' : '全部通過 ✔'); process.exit(bad ? 1 : 0); }).catch(function (e) { console.error(e); process.exit(1); });
