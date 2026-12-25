#!/usr/bin/env node
/* 把一整張的牌面大圖（9 欄 x 5 列、每張 220x302）切成 42 張小圖，寫成 tiles-data.js。
   大圖 1980x1510 又是漸進式 JPEG，舊 iPad 每畫一張牌就要解一次整張，點一張牌要等一兩秒；小圖很快。
   用法：node tools/split-tiles.js 舊的tiles-data.js（TILES_DATA 是整張圖的那種） */
'use strict';
var fs = require('fs'), path = require('path'), T = require('../tests/banqi-online.js');
var win = {}; new Function('window', fs.readFileSync(process.argv[2], 'utf8'))(win);
if (typeof win.TILES_DATA !== 'string') throw new Error('來源要是整張大圖');
T.main(async function (phone) {
  var P = await phone('切牌', 400, 700, 1, true); await P.go();
  var out = await P.ev('(async function(){var m=new Image();m.src=' + JSON.stringify(win.TILES_DATA) + ';await m.decode();if(m.width!==1980||m.height!==1510)return null;var r=[];for(var t=0;t<42;t++){var c=document.createElement("canvas");c.width=220;c.height=302;c.getContext("2d").drawImage(m,t%9*220,Math.floor(t/9)*302,220,302,0,0,220,302);r.push(c.toDataURL("image/jpeg",.9))}return r})()');
  if (!out || out.length !== 42) throw new Error('切圖失敗');
  fs.writeFileSync(path.join(__dirname, '..', 'tiles-data.js'), '/* 傳統台灣麻將牌面 42 張（依牌號 0-41，每張 220x302）base64 內嵌：\n   來源 Wikimedia Commons "Mahjong eg TW South.jpg" 作者 Cangjie6，CC BY-SA 4.0\n   https://commons.wikimedia.org/wiki/File:Mahjong_eg_TW_South.jpg\n   由 2811x2109 原圖裁切，用 tools/split-tiles.js 產生。 */\nwindow.TILES_DATA = [\n' + out.map(function (s) { return '"' + s + '"'; }).join(',\n') + '\n];\n');
  console.log('42 張，共 ' + Math.round(out.join('').length / 1024) + ' KB，最大 ' + Math.max.apply(null, out.map(function (s) { return s.length; })));
}).then(function () { process.exit(0); }, function (e) { console.log(e); process.exit(1); });
