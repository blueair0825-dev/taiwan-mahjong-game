#!/usr/bin/env node
/* 產生 boom-art.js：把爆炸貓的牌面原圖縮小（用 Chrome 轉成 webp），包成文字檔。
   用法：node tools/make-boom-art.js [原圖資料夾]   沒寫就用外層的「炸彈貓卡圖」。換圖：改下面 FILES 的檔名再跑一次。 */
'use strict';
var fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process'), ROOT = path.resolve(__dirname, '..'), DIR = path.resolve(process.argv[2] || path.join(ROOT, '..', '炸彈貓卡圖'));
/* 代號: [檔名, 放大幾倍]（主角畫得小的裁近一點） */
var FILES = { bomb: ['bomb', 1.06], defuse: ['defuse', 1.15], attack: ['attack', 1.4], skip: ['skip', 1.05], favor: ['favor', 1.05], shuffle: ['shuffle', 1.05], future: ['future-2', 1.12], nope: ['nope', 1.05],
  cat1: ['cat1', 1.05], cat2: ['taco', 1.05], cat3: ['potato', 1.05], cat4: ['beard', 1.05], cat5: ['rainbow', 1.05], back: ['back', 1] };
var W = 300, H = 345, BACK = 420; // 牌面寬:高 = 1:1.15，牌背整張
var chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].filter(fs.existsSync)[0]; if (!chrome) throw new Error('找不到 Chrome');
var tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'boom-art-')), html = path.join(tmp, 'a.html');
var data = Object.keys(FILES).map(function (k) { return [k, 'data:image/png;base64,' + fs.readFileSync(path.join(DIR, FILES[k][0] + '.png')).toString('base64'), FILES[k][1]]; });
fs.writeFileSync(html, '<!DOCTYPE html><meta charset="utf-8"><pre id="o"></pre>' + data.map(function (d) { return '<img id="' + d[0] + '" data-z="' + d[2] + '" src="' + d[1] + '">'; }).join('') +
  '<script>onload=function(){var R={};[].forEach.call(document.images,function(i){var h=i.id==="back"?' + BACK + ':' + H + ',c=document.createElement("canvas");c.width=' + W + ';c.height=h;var s=Math.max(' + W + '/i.naturalWidth,h/i.naturalHeight)*i.dataset.z,w=i.naturalWidth*s,t=i.naturalHeight*s,x=c.getContext("2d");x.imageSmoothingQuality="high";x.drawImage(i,(' + W + '-w)/2,(h-t)/2,w,t);R[i.id]=c.toDataURL("image/webp",.82)});document.body.innerHTML="";var o=document.createElement("pre");o.textContent="@@"+JSON.stringify(R)+"@@";document.body.appendChild(o)}</script>');
var out = cp.execFileSync(chrome, ['--headless=new', '--disable-gpu', '--user-data-dir=' + path.join(tmp, 'p'), '--dump-dom', 'file:///' + html.replace(/\\/g, '/')], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] });
var m = out.match(/@@(\{[\s\S]*?\})@@<\/pre>/); if (!m) throw new Error('轉圖失敗'); var art = JSON.parse(m[1]);
Object.keys(FILES).forEach(function (k) { if (!/^data:image\/webp;base64,/.test(art[k])) throw new Error(k + ' 轉圖失敗'); });
fs.writeFileSync(path.join(ROOT, 'boom-art.js'), '/* 爆炸貓 boom-art.js — 牌面圖（生圖工具畫的），由 tools/make-boom-art.js 產生，不要手改 */\nwindow.BoomArt = {\n' + Object.keys(FILES).map(function (k) { return '  ' + k + ": '" + art[k] + "'"; }).join(',\n') + '\n};\n');
console.log('boom-art.js ' + Math.round(fs.statSync(path.join(ROOT, 'boom-art.js')).size / 1024) + ' KB，' + Object.keys(FILES).length + ' 張');
