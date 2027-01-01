#!/usr/bin/env node
/* 產生 old-ipad.css：舊 iPad（iPadOS 14，Safari 14）專用樣式。
   改過 style.css／big2.css／stairs.css／banqi.css／draw.css／sketch.css／bluff.css／camel.css／richman.css／eleven.css／spy.css／boom.css／avalon.css／tale.css／bang.css 之後要重跑一次：node tools/make-old-ipad.js
   （忘記跑的話 tests/run-tests.js 會失敗提醒。）
   舊 Safari 不認得的寫法換成認得的；flex 的間距和 :has() 由 old-ipad.js 補。 */
'use strict';
var fs = require('fs'), path = require('path'), ROOT = path.resolve(__dirname, '..');
var FILES = ['style.css', 'big2.css', 'stairs.css', 'banqi.css', 'draw.css', 'sketch.css', 'bluff.css', 'camel.css', 'richman.css', 'eleven.css', 'spy.css', 'boom.css', 'avalon.css', 'tale.css', 'bang.css'];

/* 依分隔字元切開，括號與引號裡的不切 */
function split(s, sep) {
  var out = [], d = 0, q = '', cur = '';
  for (var i = 0; i < s.length; i++) {
    var c = s[i];
    if (q) { if (c === q && s[i - 1] !== '\\') q = ''; }
    else if (c === '"' || c === "'") q = c;
    else if (c === '(' || c === '[') d++;
    else if (c === ')' || c === ']') d--;
    if (!q && !d && (sep === ' ' ? /\s/.test(c) : c === sep)) { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur);
  return out.map(function (x) { return x.trim(); }).filter(Boolean);
}
function parse(s) { // → [{head, body}|{head, kids}|{raw}]
  var out = [], i = 0;
  while (i < s.length) {
    var j = i, q = '', d = 0;
    for (; j < s.length; j++) { var c = s[j]; if (q) { if (c === q) q = ''; } else if (c === '"' || c === "'") q = c; else if (c === '(') d++; else if (c === ')') d--; else if (!d && (c === '{' || c === ';')) break; }
    if (j >= s.length) break;
    if (s[j] === ';') { out.push({ raw: s.slice(i, j + 1).trim() }); i = j + 1; continue; }
    var head = s.slice(i, j).trim(), k = j + 1, n = 1; q = '';
    for (; k < s.length && n; k++) { var e = s[k]; if (q) { if (e === q) q = ''; } else if (e === '"' || e === "'") q = e; else if (e === '{') n++; else if (e === '}') n--; }
    var body = s.slice(j + 1, k - 1);
    out.push(/^@(media|supports|(-webkit-)?keyframes)/.test(head) ? { head: head, kids: parse(body) } : { head: head, body: body });
    i = k;
  }
  return out;
}
var has = [];
function selector(sel) { // X:has(Y)Z → X.old-hasNZ，並補回 Y 原本的優先權
  for (var at; (at = sel.indexOf(':has(')) >= 0;) {
    var d = 0, k = at + 4; do { if (sel[k] === '(') d++; if (sel[k] === ')') d--; k++; } while (d);
    var pre = sel.slice(0, at), inner = sel.slice(at + 5, k - 1);
    if (/^[>+~]/.test(inner) || /:has\(/.test(inner) || split(inner, ',').length > 1) throw new Error('沒處理過的 :has：' + sel);
    var key = pre + '|' + inner, n = has.findIndex(function (h) { return h[0] + '|' + h[1] === key; });
    if (n < 0) { n = has.length; has.push([pre, inner]); }
    var ids = (inner.match(/#[\w-]+/g) || []).length, cls = (inner.match(/\.[\w-]+|\[[^\]]*\]|:(?!not)[\w-]+/g) || []).length;
    sel = pre + ('.old-has' + n).repeat(Math.max(1, cls)) + ':not(#old-x)'.repeat(ids) + sel.slice(k);
  }
  return sel;
}
function decls(body) {
  var list = split(body, ';').map(function (d) { var i = d.indexOf(':'); return [d.slice(0, i).trim(), d.slice(i + 1).trim()]; }), out = [];
  var get = function (p) { var r = list.filter(function (d) { return d[0] === p; }).pop(); return r && r[1]; };
  list.forEach(function (d) {
    var p = d[0], v = d[1], imp = /!important/.test(v) ? '!important' : '', raw = v.replace(/\s*!important/, '');
    var put = function (a, b) { out.push(a + ':' + b + imp); };
    raw = raw.replace(/(\d*\.?\d+)dvh/g, 'calc(var(--dvh,1vh)*$1)');
    if (p === 'inset') { var a = split(raw, ' '); put('top', a[0]); put('right', a[1] || a[0]); put('bottom', a[2] || a[0]); put('left', a[3] || a[1] || a[0]); return; }
    if (/^inset-/.test(p) || p === 'rotate' || p === 'scale') throw new Error('沒處理過：' + d);
    if (p === 'translate') { // 目前只有聊天泡泡在用，它本身還有 translateY(-50%)
      if (raw !== '-50% 0' && raw !== '0 0') throw new Error('沒處理過的 translate：' + raw);
      put('transform', 'translate(' + (raw === '0 0' ? '0' : '-50%') + ',-50%)'); return;
    }
    if (p === 'aspect-ratio') {
      if (raw === 'auto') { put('--ar', '0px'); return; }
      var r = split(raw, '/'), k = +(r[1] || 1) / +r[0], w = (get('width') || '').replace(/\s*!important/, ''), h = get('height');
      if (!(k > 0)) throw new Error('沒處理過的 aspect-ratio：' + raw);
      if (w && !/%|auto/.test(w) && (!h || h === 'auto')) { put('height', 'calc((' + w + ')*' + k.toFixed(5) + ')'); put('--ar', '0px'); }
      else put('--ar', (k * 100).toFixed(3) + '%');
      return;
    }
    if (p === 'height' && raw === 'auto' && /^[^%]*$/.test(get('width') || '%') && get('aspect-ratio') && get('aspect-ratio') !== 'auto') return;
    if (p === 'user-select') put('-webkit-user-select', raw);
    if (p === 'overflow-wrap' && raw === 'anywhere') put('word-break', 'break-word');
    put(p, raw);
    // 記下哪一邊是 auto：補間距時不能把 auto 蓋掉
    if (p === 'margin') { var m = split(raw, ' '); [m[0], m[1] || m[0], m[2] || m[0], m[3] || m[1] || m[0]].forEach(function (x, i) { put('--m' + 'trbl'[i], x === 'auto' ? '1' : '0'); }); }
    var s = /^margin-(top|right|bottom|left)$/.exec(p); if (s) put('--m' + s[1][0], raw === 'auto' ? '1' : '0');
  });
  return out.join(';');
}
function emit(nodes, frames) {
  return nodes.map(function (n) {
    if (n.raw) return n.raw;
    if (/^@supports not \(inset/.test(n.head)) return ''; // 暗棋自己的替代寫法，這裡全部統一處理
    if (n.kids) return n.head + '{\n' + emit(n.kids, /keyframes/.test(n.head)) + '\n}';
    if (frames || n.head[0] === '@') return n.head + '{' + n.body.trim() + '}';
    return split(n.head, ',').map(selector).join(',') + '{' + decls(n.body) + '}';
  }).filter(Boolean).join('\n');
}
/* 只給媽媽的平板：麻將右上角的聊天、選單放大換鮮明顏色（其他裝置不變） */
var TABLET = '/*TABLET*/\n@media (min-width:700px) and (min-height:600px){\n' +
  '#topbar #btn-float-chat,#topbar #btn-game-menu{font-size:25px!important;line-height:1.15;padding:7px 20px!important;border:3px solid #fff!important;color:#fff!important;text-shadow:0 2px 3px rgba(0,0,0,.55);box-shadow:0 3px 10px rgba(0,0,0,.6)}\n' +
  '#topbar #btn-float-chat{background:linear-gradient(180deg,#2f9bff,#0b4fb3)!important}\n#topbar #btn-game-menu{background:linear-gradient(180deg,#ff8a1f,#d33c00)!important;margin-left:6px}\n' +
  // 按鈕放在手牌上方的空位（位置由 app.js 的 layoutDock 算），牌桌不縮
  '#action-bar.own-dock:not(.collapsed){position:absolute!important;left:var(--dock-l)!important;top:var(--dock-t)!important;right:auto!important;bottom:auto!important;width:var(--dock-w)!important;height:var(--dock-h)!important;min-height:0!important;margin:0!important;padding:0!important;display:flex!important;flex-wrap:nowrap!important;justify-content:flex-end!important;align-items:stretch!important;pointer-events:none;z-index:30}\n' +
  '#action-bar.own-dock button{flex:1 1 0!important;width:auto!important;min-width:0!important;max-width:none!important;height:auto!important;min-height:0!important;margin-top:0!important;margin-bottom:0!important;padding:0 4px!important;font-size:var(--dock-font)!important;line-height:1.1!important;white-space:nowrap;pointer-events:auto}\n#action-bar.own-dock .act-discard{flex-grow:1.5!important}\n' +
  '#chi-options{position:absolute!important;left:0!important;right:0!important;width:max-content;max-width:96%;margin:0 auto!important;top:auto!important;bottom:var(--dock-chi,240px)!important;transform:none!important;z-index:40;background:rgba(20,12,4,.9)!important;border-radius:14px}\n' +
  '#own-bar .own-identity,#own-bar #own-melds{align-self:flex-start!important}\n' +
  '#topbar #btn-float-chat:active,#topbar #btn-game-menu:active{filter:brightness(1.35)}\n#game-menu{top:60px;max-height:calc(var(--app-h,100vh) - 68px)}\n}\n@media (min-width:700px) and (min-height:600px) and (orientation:portrait){#game-menu{top:72px;max-height:calc(var(--app-h,100vh) - 80px)}#game.spectating #game-menu{top:106px;max-height:calc(var(--app-h,100vh) - 114px)}}\n/*ENDTABLET*/';
/* 舊 iPad 畫濾鏡很吃力（點一張牌就有 16 張要變暗）：改成蓋一層半透明黑，看起來一樣；名牌、代打的閃光停在亮的樣子 */
var LIGHT = '#hand .tile,#hand .tile.selected,#hand.old-has0 .tile:not(.selected){filter:none!important;transition:none!important}\n' +
  '#hand.old-has0 .tile:not(.selected) .tile-sprite::after{content:"";position:absolute;top:0;right:0;bottom:0;left:0;background:rgba(0,0,0,.16)}\n' +
  '#hand .tile.selected,.nameplate.turn,.avatar-wrap.turn-now,.autoplay-badge{animation:none!important}\n#game .avatar{filter:none!important}\n.hu-rays{animation:none!important}';
function build() {
  has = [];
  var css = FILES.map(function (f) { return '/* ' + f + ' */\n' + emit(parse(fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n').replace(/\/\*[\s\S]*?\*\//g, ''))); }).join('\n');
  css = '/* 自動產生，不要直接改。請改原本的 css 再執行 node tools/make-old-ipad.js */\n' +
    'html{background-color:#2f1a10}\n' + // 主畫面 App 底部多出來的一條不要是白色
    '*{--ar:0px;--mt:0;--mr:0;--mb:0;--ml:0}\n.tile::before{content:"";flex:none;width:0;padding-top:calc(var(--ar) + .6px)}\n.tile.sz-hand::before{padding-top:calc(var(--ar) - 2.2px)}\n' + // 扣掉牌的邊框
    '.old-pb::before{margin-right:var(--oldg)!important}.old-pbc::before{margin-bottom:var(--oldg)!important}.old-pa::after{margin-left:var(--oldg)!important}.old-pac::after{margin-top:var(--oldg)!important}\n' + css + '\n';
  if (has.findIndex(function (h) { return h[0] === '#hand' && h[1] === '.tile.selected'; }) !== 0) throw new Error('LIGHT 裡的 old-has0 要改號碼');
  css += '\n' + LIGHT + '\n' + TABLET + '\n';
  var js = fs.readFileSync(path.join(ROOT, 'old-ipad.js'), 'utf8').replace(/\r\n/g, '\n')
    .replace(/(\/\*HAS\*\/)[\s\S]*?(\/\*END\*\/)/, function (_, a, b) { return a + JSON.stringify(has) + b; });
  return { css: css, js: js };
}
module.exports = build;
if (require.main === module) {
  var r = build(); fs.writeFileSync(path.join(ROOT, 'old-ipad.css'), r.css); fs.writeFileSync(path.join(ROOT, 'old-ipad.js'), r.js);
  console.log('old-ipad.css ' + r.css.length + ' 字，:has ' + has.length + ' 種');
}
