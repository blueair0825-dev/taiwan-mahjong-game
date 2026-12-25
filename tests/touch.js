#!/usr/bin/env node
/* 手指點擊測試：用真的觸控訊號（不是 click()）點手牌和按鈕，按法照老人家的習慣：
   短按、按久、按著稍微滑、按到牌的下緣、另一根手指扶著螢幕、連點。
   用法：node tests/touch.js    OLD=1 模擬舊 iPad    MJ_ROOT=舊版資料夾 可以看修正前的樣子 */
'use strict';
var T = require('./banqi-online.js'), bad = 0;
function ok(v, n, d) { console.log((v ? '  ✓ ' : '  ✗ ') + n + (v ? '' : ' ' + JSON.stringify(d))); if (!v) bad++; }
T.main(async function (phone) {
  await Promise.all((process.env.SIZES ? JSON.parse(process.env.SIZES) : [[1024, 748], [768, 1004], [390, 760], [844, 390], [339, 661]]).map(async function (s) {
    var w = s[0], P = await phone('指' + w, w, s[1], 1, true), at = w + '×' + s[1] + ' ';
    var send = function (type, pts) { return P.send('Input.dispatchTouchEvent', { type: type, touchPoints: pts }); };
    var press = async function (x, y, o) { o = o || {};
      var palm = o.palm ? [{ x: 4, y: s[1] / 2, id: 9 }] : [], p = { x: x, y: y, id: 1 };
      if (o.palm) await send('touchStart', palm);
      await send('touchStart', palm.concat([p])); if (o.hold) await T.sleep(o.hold);
      if (o.dx) await send('touchMove', palm.concat([{ x: x + o.dx, y: y, id: 1 }]));
      await send('touchEnd', palm); if (o.palm) await send('touchEnd', []); await T.sleep(150); };
    var box = function (sel) { return P.ev('(function(){var e=document.querySelector(' + JSON.stringify(sel) + ');if(!e)return null;var r=e.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2,b:r.bottom,w:r.width}})()'); };
    var sel = function () { return P.ev('__mjPerf.state.selectedTileIdx'); };
    await P.go(); await P.ev('__T.enter("指' + w + '")'); await T.until(function () { return P.ev('__mjPerf.state.screen==="hall"'); }, 9000);
    await P.ev('["btn-enter-mahjong","btn-hall-single","btn-single-start"].forEach(function(i){document.getElementById(i).click()})');
    var mine = function () { return P.ev('(function(){var v=__mjPerf.state.view;if(__mjPerf.state.screen!=="game"||!v)return false;var p=document.querySelector("#action-bar .act-pass");if(p)p.click();return !!v.myTurn&&!__mjPerf.state.peek.active&&!document.querySelector("#action-bar .act-pass")})()'); };
    ok(await T.until(mine, 40000), at + '輪到自己');
    var ways = { '短按': {}, '按久 1.2 秒': { hold: 1200 }, '按著滑一點': { hold: 200, dx: 9 }, '另一根手指扶著': { palm: true }, '按到下緣': { low: true } }, i = 1;
    for (var k in ways) {
      await P.ev('__mjPerf.state.selectedTileIdx=-1;__mjPerf.render()'); await T.sleep(180);
      var b = await box('#hand .tile[data-idx="' + i + '"]'); await press(b.x, ways[k].low ? Math.min(b.b + 5, s[1] - 1) : b.y, ways[k]);
      var got = await sel(); ok(got === i, at + '選牌・' + k, got); i++;
    }
    var m = await box('#btn-game-menu'), open = function () { return P.ev('!document.getElementById("game-menu").classList.contains("hidden")'); };
    await press(m.x, m.y, { hold: 900 }); ok(await open(), at + '選單・按久會打開');
    await press(m.x, m.y); ok(!(await open()), at + '選單・再按會關（沒有按到兩次）');
    // 按著的時候別的地方捲動（聊天室來新訊息），一樣要算
    await P.ev('setTimeout(function(){document.getElementById("chat-panel").dispatchEvent(new Event("scroll"))},300);0'); await press(m.x, m.y, { hold: 900 }); ok(await open(), at + '選單・按著時聊天室捲動也會打開'); await press(m.x, m.y);
    // 滑動選單：會捲、不會按到裡面的按鈕
    await press(m.x, m.y); var g = await P.ev('(function(){var e=document.getElementById("btn-autoplay")||document.querySelector("#game-menu button");var r=e.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()');
    await send('touchStart', [{ x: g.x, y: g.y, id: 1 }]); for (var q = 1; q < 8; q++) await send('touchMove', [{ x: g.x, y: g.y - q * 12, id: 1 }]); await send('touchEnd', []); await T.sleep(400);
    ok(!(await P.ev('!!__mjPerf.state.myAutoplay')), at + '滑動選單不會誤按代打');
    if (await open()) { m = await box('#btn-game-menu'); await press(m.x, m.y); }
    // 打出去：按久一點也只打一張
    var h = await box('#hand .tile[data-idx="2"]'); await press(h.x, h.y); await T.sleep(400);
    await P.ev('window.__n=0;window.__h=__mjPerf.state.view.myHand.length;document.addEventListener("click",function(e){if(e.target.closest&&e.target.closest(".act-discard"))__n++},true)');
    var d = await box('#action-bar .act-discard'); if (!d) { console.log(at + '沒有打出按鈕', await P.ev('JSON.stringify({sel:__mjPerf.state.selectedTileIdx,turn:__mjPerf.state.view.myTurn,phase:__mjPerf.state.view.phase,menu:!document.getElementById("game-menu").classList.contains("hidden"),bar:document.getElementById("action-bar").textContent})')); d = h; }
    var under = await P.ev('(function(){var e=document.elementFromPoint(' + d.x + ',' + d.y + ');return e&&(e.id||e.className)+" "+e.textContent.slice(0,20)})()'); await press(d.x, d.y, { hold: 900, dx: 6 });
    ok(await T.until(function () { return P.ev('__mjPerf.state.view.myHand.length===__h-1||!__mjPerf.state.view.myTurn'); }, 4000), at + '打出這張・按久也打得出去', [under, d]); var n = await P.ev('__n'); ok(n === 1, at + '只送出一次', n);
  }));
}).then(function () { console.log(bad ? '有 ' + bad + ' 個問題' : '全部通過 ✔'); process.exit(bad ? 1 : 0); }, function (e) { console.log(e); process.exit(1); });
