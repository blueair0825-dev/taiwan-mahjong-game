/* 大廳分類與「有人開房間等你」：假連線、假手機。用法：
   node tests/hall-online.js join0|join1|join2|join3   各遊戲開房 → 另一支手機在大廳按「加入」
   node tests/hall-online.js views                各種螢幕的大廳（SHOTS=資料夾 會拍照） */
'use strict';
var T = require('./banqi-online.js'), fs = require('fs'), sleep = T.sleep, until = T.until, bad = 0, mode = process.argv[2] || 'join0', SHOTS = process.env.SHOTS;
function ok(v, name, more) { if (!v) bad++; console.log((v ? '  ✓ ' : '  ✗ ') + name + (v ? '' : ' ' + JSON.stringify(more))); }
var KEY = { banqi: 'bq', draw: 'dw', sketch: 'dw', tale: 'tp', spy: 'sp', avalon: 'av', bluff: 'bl', eleven: 'evp', boom: 'bm', stairs: 'st', bang: 'bg' };
var SETS = [['mahjong', 'big2', 'idiot2', 'banqi'], ['draw', 'sketch', 'tale', 'spy'], ['avalon', 'bluff', 'boom'], ['stairs', 'bang', 'eleven']];
function hallReady(P) { return until(function () { return P.ev('__mjPerf.state.screen==="hall"'); }, 9000); }
async function phone(mk, name, w, h) { var P = await mk(name, w, h, 1, true); await P.go(); await P.ev('__T.enter("' + name + '")'); ok(await hallReady(P), name + ' 進大廳'); return P; }
var HOT = '[].map.call(document.querySelectorAll("#hall-hot:not(.hidden) .hall-game-card"),function(c){return c.innerText.replace(/\\s+/g," ")})';
async function create(P, g) {
  await P.ev('document.getElementById("btn-enter-' + g + '").click()'); await sleep(300);
  if (!KEY[g]) { await P.ev('document.getElementById("btn-hall-' + (g === 'mahjong' ? '' : g + '-') + 'create").click()'); return; }
  var k = KEY[g]; await P.ev('(function(){var r=document.querySelector("#' + g + ' [data-' + k + '=rooms]")||document.querySelector("[data-' + k + '=rooms]");if(r&&!document.querySelector("#' + g + ' [data-' + k + '=create]"))r.click()})()'); await sleep(200);
  await P.ev('document.querySelector("#' + g + ' [data-' + k + '=create]").click()');
}
async function joins(mk) {
  for (var g of SETS[+mode.slice(4)]) {
    var A = await phone(mk, '媽媽' + g.slice(0, 4), 390, 760), B = await phone(mk, '阿公' + g.slice(0, 4), 374, 765);
    ok((await B.ev(HOT)).length === 0, g + '：沒人開房時不出現');
    await create(A, g);
    var seen = await until(async function () { return (await B.ev(HOT)).length === 1; }, 12000), txt = await B.ev(HOT);
    ok(seen && /媽媽/.test(txt[0]) && /1 人在等/.test(txt[0]), g + '：看得到誰開的、幾人', txt);
    await B.ev('document.querySelector("#hall-hot [data-hot]").scrollIntoView({block:"center"})');
    await B.ev('window.__b=document.querySelector("#hall-hot [data-hot]")'); await sleep(4500);
    ok(await B.ev('document.querySelector("#hall-hot [data-hot]")===window.__b'), g + '：按鈕沒有一直被換掉');
    await B.ev('window.__b.click()');
    // 房主那邊真的看到第二個人
    ok(await until(async function () { return /阿公/.test(await A.ev('(function(){var s=__mjPerf.state.screen;var e=[].filter.call(document.querySelectorAll("#app>section"),function(x){return x.offsetParent||x.offsetHeight});return e.map(function(x){return x.innerText}).join(" ")})()')); }, 12000), g + '：按加入就進到同一間', [await B.ev('__mjPerf.state.screen'), await A.ev('__mjPerf.state.screen')]);
    var e = [(await A.info()).errs, (await B.info()).errs]; ok(!e[0].length && !e[1].length, g + '：沒有程式錯誤', e);
    await A.ev('localStorage.clear();sessionStorage.clear()'); await B.ev('localStorage.clear();sessionStorage.clear()'); await A.send('Page.navigate', { url: 'about:blank' }); await B.send('Page.navigate', { url: 'about:blank' });
  }
}
async function views(mk) {
  var S = [[320, 454], [342, 573], [374, 765], [430, 880], [667, 331], [852, 345], [768, 954], [1180, 750]];
  var P = await phone(mk, '阿公', 430, 880);
  await P.ev('(function(){var n=Date.now()+1e6,s=__mjPerf.state;s.hallPeople.x={clientId:"x",name:"超級長的名字十個字",avatar:"handsome",status:"room",ts:n};s.hallRooms.r1={type:"room",game:"mahjong",roomId:"r1",roomCode:"1234",name:"媽媽的房間",hostName:"媽媽",hostClientId:"y",humans:2,status:"waiting",ts:n};var t=TaleNet.rooms;TaleNet.rooms=function(){return [{roomId:"t1",hostId:"x",name:"房",humans:3,playing:false}]};MJHall.renderHall()})()');
  for (var x of S) {
    await P.size(x[0], x[1]); await sleep(300); var n = x.join('×');
    var r = await P.ev(`(function(){var H=document.getElementById("hall"),o={miss:[],over:[]};
      document.querySelector('[data-cat=all]').click();H.scrollTop=0;
      [].forEach.call(document.querySelectorAll("#hall-games button,#hall-games .hall-game-name,#hall-games b,#hall-games span"),function(e){var q=e.getBoundingClientRect();if(!q.width)return;if(q.right>innerWidth||q.left<0||e.scrollWidth>e.clientWidth+1&&e.clientWidth)o.over.push(e.textContent)});
      [].forEach.call(document.querySelectorAll("#hall-games button"),function(e){if(!e.offsetParent)return;e.scrollIntoView({block:"center"});var q=e.getBoundingClientRect(),t=document.elementFromPoint(q.left+q.width/2,q.top+q.height/2);if(!(t===e||e.contains(t)))o.miss.push(e.id||e.textContent)});
      var c=document.querySelector(".hall-card").getBoundingClientRect(),z=document.getElementById("btn-hall-chat").getBoundingClientRect();o.inside=z.bottom<=c.bottom&&z.right<=c.right;
      document.getElementById("btn-enter-stairs").scrollIntoView({block:"center"});var k=document.getElementById("hall-cats").getBoundingClientRect(),h=H.getBoundingClientRect();o.stick=Math.round(k.top-h.top);
      document.querySelector('[data-cat=pic]').click();var ks=document.getElementById("hall-cats").getBoundingClientRect(),hot=document.getElementById("hall-hot").getBoundingClientRect();o.cat=[].filter.call(document.querySelectorAll("[data-group] .hall-game-card"),function(e){return e.offsetParent}).length;o.under=Math.round(hot.top-ks.bottom);return o})()`);
    ok(r && !r.miss.length && r.inside, '大廳 ' + n + '：每個按鈕都按得到', r); ok(r && !r.over.length, '大廳 ' + n + '：字沒有超出', r && r.over);
    ok(r && r.stick >= -12 && r.stick <= 1, '大廳 ' + n + '：分類按鈕留在最上面', r && r.stick); ok(r && r.cat === 3 && r.under >= 0, '大廳 ' + n + '：換分類只剩那一類，從頭看起', r);
    if (SHOTS) for (var m of ['all', 'mid', 'spy']) {
      await P.ev(m === 'all' ? 'document.querySelector("[data-cat=all]").click();document.getElementById("hall").scrollTop=0' : m === 'mid' ? 'document.getElementById("btn-enter-draw").scrollIntoView({block:"center"})' : 'document.querySelector("[data-cat=bluff]").click()'); await sleep(200);
      var im = await P.send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(SHOTS + '/hall-' + n + '-' + m + '.png', Buffer.from(im.result.data, 'base64'));
    }
  }
  // 捲到下面時上面多一間房，畫面不跳
  await P.size(374, 765); await P.ev('document.querySelector("[data-cat=all]").click()'); await sleep(200);
  var j = await P.ev('(function(){var e=document.getElementById("btn-enter-stairs");e.scrollIntoView({block:"center"});var a=e.getBoundingClientRect().top;delete __mjPerf.state.hallRooms.r1;MJHall.renderHall();var b=e.getBoundingClientRect().top;TaleNet.rooms=function(){return []};MJHall.renderHall();return [a,b,e.getBoundingClientRect().top,document.getElementById("hall-hot").className]})()');
  var slack = process.env.OLD ? 10 : 3; // 舊 iPad 的間距是程式補的，差幾點看不出來
  ok(Math.abs(j[0] - j[1]) < slack && Math.abs(j[0] - j[2]) < slack && /hidden/.test(j[3]), '房間變多變少，正在看的遊戲不會跳走', j);
  ok(!(await P.info()).errs.length, '沒有程式錯誤', (await P.info()).errs);
}
T.main(mode === 'views' ? views : joins).then(function () { console.log(bad ? '失敗 ' + bad : '全部通過'); process.exit(bad ? 1 : 0); }).catch(function (e) { console.error(e); process.exit(1); });
