/* 駱駝大賽 camel.js — 畫面：沙漠地圖、底部抽屜三大動作、神秘骰、衝刺、段結算、結算揭曉。
   規則在 camel-engine.js，房間在 camel-net.js；版面照定版示意圖 funny.html／settle.html。
   全部畫面渲染進 #cm-root，面板用 #cm-panel（照 bluff.js 的 showPanel 模式搬 voice-bar）。 */
(function () {
  'use strict';
  var E = window.CamelEngine, NET = window.CamelNet, BR = window.__camelBridge;
  if (!E || !NET || !BR) return;
  var N = NET.state, PREF = 'catmj-camel-pref', GUESS = 'catmj-camel-guess-';
  var LV = { easy: '簡單', normal: '普通', hard: '厲害' };
  var NORMAL = E.NORMAL || ['red', 'blue', 'yellow', 'green', 'purple'];
  var CRAZY = E.CRAZY || ['black', 'white'];
  var ALL = E.CAMELS || NORMAL.concat(CRAZY);
  var PALETTE = { red: '#c93b32', blue: '#2767c9', yellow: '#d9930d', green: '#2e9e57', purple: '#7c4dbc', black: '#222222', white: '#9aa3ad' };
  var VISUAL = [13, 14, 15, 16, 12, 11, 10, 9, 5, 6, 7, 8, 4, 3, 2, 1];
  var S = { active: false, page: '', panel: false, sheet: '', sheetMin: false, tileDir: 0, tilePos: 0, guessKind: 'champ',
    lastSeq: null, round: null, turnKey: '', anim: null, animUntil: 0, animTimers: [], pendingEv: null,
    prevStacks: null, roomSig: '', bgm: null, diceSnd: null, toast: null, toastTimer: null, seatToastFor: '',
    fabDrag: null, fabSuppressClick: 0, zoom: { s: 1, x: 0, y: 0 }, zp: {}, pinch: null, zoomSuppressClick: 0, lastTap: null };
  function $(id) { return document.getElementById(id); }
  function pref() { var p; try { p = JSON.parse(localStorage.getItem(PREF)); } catch (e) {} p = p || {};
    return { ai: Math.max(1, Math.min(5, Math.floor(p.ai) || 3)), level: LV[p.level] ? p.level : 'normal' }; }
  function setPref(o) { try { localStorage.setItem(PREF, JSON.stringify(Object.assign(pref(), o))); } catch (e) {} }
  /* 浮動行動鈕可拖曳：位置以「地圖內可移動範圍的比例」存 localStorage，換局/重開/換螢幕尺寸都維持 */
  var FAB_KEY = 'catmj-camel-fab', FAB_MARGIN = 10;
  function fabPos() {
    var p; try { p = JSON.parse(localStorage.getItem(FAB_KEY)); } catch (e) {}
    p = p || {};
    var x = typeof p.x === 'number' && isFinite(p.x) ? p.x : 1; /* 預設右下 */
    var y = typeof p.y === 'number' && isFinite(p.y) ? p.y : 1;
    return { x: Math.max(0, Math.min(1, x)), y: Math.max(0, Math.min(1, y)) };
  }
  function saveFabPos(x, y) {
    try { localStorage.setItem(FAB_KEY, JSON.stringify({
      x: Math.max(0, Math.min(1, x)), y: Math.max(0, Math.min(1, y)) })); } catch (e) {}
  }
  function placeFab() { /* 依記住的比例把浮動鈕放回地圖內（夾邊界，不出地圖） */
    var root = $('cm-root'); if (!root) return;
    var fab = root.querySelector('.cm-fab'), board = root.querySelector('.cm-board');
    if (!fab || !board) return;
    var app = fab.offsetParent || root.querySelector('.cm-app'); if (!app) return;
    var br = board.getBoundingClientRect(), ar = app.getBoundingClientRect();
    var fw = fab.offsetWidth, fh = fab.offsetHeight, p = fabPos();
    var rangeX = Math.max(0, br.width - fw - FAB_MARGIN * 2);
    var rangeY = Math.max(0, br.height - fh - FAB_MARGIN * 2);
    fab.style.left = (br.left - ar.left + FAB_MARGIN + p.x * rangeX) + 'px';
    fab.style.top = (br.top - ar.top + FAB_MARGIN + p.y * rangeY) + 'px';
    fab.style.right = 'auto'; fab.style.bottom = 'auto';
  }
  /* 地圖雙指縮放＋拖曳平移：疊在一起時放大看清上下順序；＋/−/回全圖給不會雙指的人 */
  function zoomClamp(board) {
    var z = S.zoom, r = board.getBoundingClientRect();
    z.s = Math.max(1, Math.min(3.5, z.s));
    z.x = Math.max(r.width * (1 - z.s), Math.min(0, z.x));
    z.y = Math.max(r.height * (1 - z.s), Math.min(0, z.y));
    if (z.s <= 1.01) { z.s = 1; z.x = 0; z.y = 0; }
  }
  function zoomApply(board) {
    zoomClamp(board);
    var el = board.querySelector('.cm-zoom');
    if (el) el.style.transform = 'translate(' + S.zoom.x + 'px,' + S.zoom.y + 'px) scale(' + S.zoom.s + ')';
  }
  function zoomAt(board, cx, cy, factor) { /* 以 (cx,cy)（board 內座標）為中心縮放 */
    var z = S.zoom, ns = Math.max(1, Math.min(3.5, z.s * factor));
    z.x = cx - (cx - z.x) * ns / z.s; z.y = cy - (cy - z.y) * ns / z.s; z.s = ns;
    zoomApply(board);
  }
  function cname(c) { return (E.NAMES && E.NAMES[c]) || c; }
  function shortName(c) { return String(cname(c)).replace(/駱駝$/, ''); }
  function ccolor(c) { var x = E.COLORS && E.COLORS[c]; return (typeof x === 'string' && x.charAt(0) === '#') ? x : (PALETTE[c] || '#888'); }
  function isCrazy(c) { return CRAZY.indexOf(c) >= 0; }
  var BLANK = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
  function asset(k) { return (window.CamelAssets && window.CamelAssets[k]) || BLANK; }
  function img(c) { return asset(c); }
  var assetsLoading = false;
  function ensureAssets() {
    if (window.CamelAssets || assetsLoading) return;
    assetsLoading = true;
    var sc = document.createElement('script');
    sc.src = 'camel-assets.js?v=20270101-153';
    sc.onload = function () { if (S.active) { draw(true); bgmSync(); } };
    sc.onerror = function () { assetsLoading = false; };
    document.head.appendChild(sc);
  }
  function pname(i) { return i === N.me ? '我' : BR.esc((N.who[i] || {}).name || ''); }
  function pnameFull(i) { var w = N.who[i] || {}; return BR.esc(w.name || '') + (i === N.me ? '（你）' : ''); }
  function myTurn() { return N.phase === 'playing' && N.v && N.v.phase === 'play' && N.v.turn === N.me && N.me >= 0 && !NET.auto(); }
  function signed(n) { return n > 0 ? '+' + n : '' + n; }
  function numClass(n) { return n > 0 ? 'cm-plus-num' : n < 0 ? 'cm-minus-num' : 'cm-zero-num'; }

  /* ---------- 音樂／音效 ---------- */
  function bgmSync() {
    if (!S.bgm && window.CamelAssets) { try { S.bgm = new Audio(asset('bgm')); S.bgm.loop = true; S.bgm.volume = 0.35; } catch (e) {} }
    if (!S.bgm) return;
    if (S.active && BR.state.musicOn) { var p = S.bgm.play(); if (p && p.catch) p.catch(function () {}); }
    else if (!S.bgm.paused) S.bgm.pause();
  }
  function diceSound() {
    if (!BR.state.sfxOn) return;
    try {
      if (!S.diceSnd && window.CamelAssets) S.diceSnd = new Audio(asset('dice')); if (!S.diceSnd) return;
      S.diceSnd.currentTime = 0; var p = S.diceSnd.play(); if (p && p.catch) p.catch(function () {});
    } catch (e) {}
  }

  /* ---------- 自己猜的冠軍／墊底（本地記，別人看不到） ---------- */
  function guessKey() { return GUESS + (N.gid || ('r' + N.round)); } /* 每局唯一 gid：新局不會讀到上一局的押注（round 每開新房都從 1 開始，不可當 key） */
  function myGuesses() { var g; try { g = JSON.parse(localStorage.getItem(guessKey())); } catch (e) {}
    g = g || {}; ['champ', 'loser'].forEach(function (k) { if (typeof g[k] === 'string') g[k] = g[k] ? [g[k]] : []; if (!Array.isArray(g[k])) g[k] = []; });
    return g; }
  function saveGuess(kind, camel) { var g = myGuesses(); if (g[kind].indexOf(camel) < 0) g[kind].push(camel);
    try { localStorage.setItem(guessKey(), JSON.stringify(g));
      for (var i = localStorage.length - 1; i >= 0; i--) { var k = localStorage.key(i);
        if (k && k.indexOf(GUESS) === 0 && k !== guessKey()) localStorage.removeItem(k); } /* 清掉舊局殘留 */
    } catch (e) {} }
  function myGuessList(kind) {
    var v = N.v, fromView = v ? (v[kind] || []).filter(function (b) { return b.p === N.me && b.camel; }).map(function (b) { return b.camel; }) : [];
    return fromView.length ? fromView : myGuesses()[kind];
  }
  function guessedCamel(kind, camel) { return myGuessList(kind).indexOf(camel) >= 0; }
  function guessText() {
    var a = [], c = myGuessList('champ'), l = myGuessList('loser');
    if (c.length) a.push('冠軍猜' + c.map(shortName).join('、'));
    if (l.length) a.push('墊底猜' + l.map(shortName).join('、'));
    return a.length ? a.join('・') : '還沒猜冠軍／墊底';
  }
  function myBetsText(v) {
    var mine = (v.bets || []).filter(function (b) { return b.p === N.me; });
    return mine.length ? '已下注' + mine.map(function (b) { return shortName(b.camel) + ' ' + b.value; }).join('、') : '還沒下注';
  }
  function ticketVal(v, c) {
    var t = v.tickets && v.tickets[c];
    if (typeof t === 'number') return t;
    if (!t || !t.length) return 0;
    return Math.max.apply(null, t);
  }
  function diceLeftNames(v) {
    var rolled = (v.rolled || []).map(function (r) { return r.camel; });
    return ALL.filter(function (c) { return rolled.indexOf(c) < 0; });
  }
  function diceLeftHTML(v) { /* 底部列只顯示還沒擲的顏色（已下注看頭像卡、猜名單不顯示），彩色字不截斷 */
    var left = diceLeftNames(v);
    if (!left.length) return '本段骰子擲完了';
    return '還沒擲：' + left.map(function (c) {
      return '<i class="cm-diceleft" style="color:' + ccolor(c) + '">' + shortName(c) + '</i>';
    }).join('、');
  }

  /* ---------- 沙漠場景（直接搬 funny.html 的 scene SVG，id 改 cm- 前綴） ---------- */
  var SCENE = '<svg class="cm-scene" viewBox="0 0 400 420" preserveAspectRatio="xMidYMid slice" aria-hidden="true">'
    + '<defs><linearGradient id="cm-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe3a1"/><stop offset=".4" stop-color="#ffc078"/><stop offset="1" stop-color="#f6a95c"/></linearGradient>'
    + '<radialGradient id="cm-sun" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#fff3b0"/><stop offset=".7" stop-color="#ffe873"/><stop offset="1" stop-color="#ffd23e"/></radialGradient></defs>'
    + '<rect width="400" height="420" fill="url(#cm-sky)"/>'
    + '<circle cx="202" cy="42" r="46" fill="#ffdf6b" opacity=".4"/><circle cx="202" cy="42" r="26" fill="url(#cm-sun)"/>'
    + '<g fill="#fff" opacity=".8"><ellipse cx="66" cy="40" rx="36" ry="11"/><ellipse cx="94" cy="33" rx="24" ry="10"/><ellipse cx="300" cy="28" rx="30" ry="9"/><ellipse cx="324" cy="34" rx="20" ry="8"/></g>'
    + '<g fill="none" stroke="#8a5a22" stroke-width="2.4" stroke-linecap="round" opacity=".6"><path d="M128 66q6-6 12 0q6-6 12 0"/><path d="M252 72q5-5 10 0q5-5 10 0"/><path d="M96 92q4-4 8 0q4-4 8 0"/></g>'
    + '<polygon points="2,176 88,70 174,176" fill="#e0a458"/><polygon points="88,70 174,176 88,176" fill="#c07f36"/>'
    + '<g stroke="#a8742f" stroke-width="1.6" opacity=".55"><path d="M34 136h108M52 114h72M68 94h40"/></g>'
    + '<polygon points="122,176 178,104 234,176" fill="#eab06a"/><polygon points="178,104 234,176 178,176" fill="#cd8c42"/>'
    + '<path d="M0 196 Q90 152 195 190 T400 182 V420 H0Z" fill="#f4c87f"/>'
    + '<path d="M0 196 Q90 152 195 190 T400 182" fill="none" stroke="#ffe6b0" stroke-width="3" opacity=".8"/>'
    + '<g fill="#8a5a22" opacity=".55"><ellipse cx="292" cy="176" rx="13" ry="6"/><rect x="302" y="162" width="4" height="12" rx="2"/><ellipse cx="326" cy="180" rx="11" ry="5"/><rect x="334" y="168" width="4" height="10" rx="2"/></g>'
    + '<path d="M0 262 Q110 218 225 254 T400 246 V420 H0Z" fill="#eeb96e"/>'
    + '<path d="M0 262 Q110 218 225 254 T400 246" fill="none" stroke="#ffe0a3" stroke-width="3" opacity=".85"/>'
    + '<g><polygon points="26,292 58,258 90,292" fill="#c95f3d"/><polygon points="58,258 90,292 58,292" fill="#a84a2c"/><polygon points="50,292 58,274 66,292" fill="#5b3a08"/><path d="M58 258v-14" stroke="#8a5a22" stroke-width="3"/><polygon points="58,244 74,248 58,253" fill="#c93b32"/></g>'
    + '<path d="M0 342 Q120 300 245 334 T400 328 V420 H0Z" fill="#f7d79a"/>'
    + '<path d="M0 342 Q120 300 245 334 T400 328" fill="none" stroke="#fff0c4" stroke-width="3" opacity=".9"/>'
    + '<g stroke="#c98f45" stroke-width="2" fill="none" opacity=".55"><path d="M120 306q42-14 88-4"/><path d="M236 386q48-14 96-4"/><path d="M84 394q36-10 74-2"/><path d="M286 292q36-10 72-2"/></g>'
    + '<g fill="#fff3d0"><circle cx="150" cy="330" r="2.4"/><circle cx="262" cy="356" r="2.4"/><circle cx="96" cy="366" r="2"/><circle cx="330" cy="318" r="2"/></g>'
    + '<g><path d="M34 406 Q29 356 43 320" fill="none" stroke="#8a5a22" stroke-width="8" stroke-linecap="round"/>'
    + '<g fill="none" stroke="#27884c" stroke-width="5.5" stroke-linecap="round"><path d="M43 320 Q16 298 2 310"/><path d="M43 320 Q34 292 14 286"/><path d="M43 320 Q46 292 64 284"/><path d="M43 320 Q68 302 84 314"/><path d="M43 320 Q60 296 78 296"/></g>'
    + '<circle cx="38" cy="327" r="5.5" fill="#8a5a22"/><circle cx="49" cy="329" r="5.5" fill="#8a5a22"/></g>'
    + '<ellipse cx="350" cy="400" rx="54" ry="16" fill="#4fb3c9"/><ellipse cx="350" cy="395" rx="43" ry="11" fill="#93dcea"/>'
    + '<g stroke="#27884c" stroke-width="3.4" stroke-linecap="round"><path d="M306 398q-3-16 2-26M314 400q0-14 6-22M392 398q3-14-2-24"/></g>'
    + '<g><path d="M380 394 Q378 358 388 332" fill="none" stroke="#8a5a22" stroke-width="6.5" stroke-linecap="round"/>'
    + '<g fill="none" stroke="#27884c" stroke-width="5" stroke-linecap="round"><path d="M388 332 Q366 314 352 324"/><path d="M388 332 Q384 308 366 302"/><path d="M388 332 Q398 308 412 306"/><path d="M388 332 Q404 318 416 326"/></g></g>'
    + '<g fill="#2e9e57"><rect x="368" y="196" width="12" height="44" rx="6"/><rect x="352" y="208" width="10" height="24" rx="5"/><rect x="352" y="225" width="18" height="9" rx="4"/><rect x="384" y="202" width="10" height="22" rx="5"/><rect x="376" y="217" width="16" height="9" rx="4"/></g>'
    + '<g fill="#c9a06a"><ellipse cx="52" cy="238" rx="14" ry="7"/><ellipse cx="71" cy="242" rx="9" ry="5"/><ellipse cx="318" cy="302" rx="12" ry="6"/><ellipse cx="196" cy="398" rx="11" ry="5"/></g>'
    + '<g stroke="#7fae4c" stroke-width="3" stroke-linecap="round"><path d="M140 404q-2-12 3-20M150 405q1-11 7-17M238 300q-2-10 3-17"/></g>'
    + '<g><circle cx="300" cy="404" r="4" fill="#ff7eb0"/><circle cx="312" cy="408" r="3.4" fill="#ffd23e"/><circle cx="108" cy="410" r="3.6" fill="#ff7eb0"/><circle cx="120" cy="406" r="3" fill="#fff"/></g>'
    + '<g><ellipse cx="268" cy="118" rx="7" ry="4.4" fill="#7c4dbc" transform="rotate(-28 268 118)"/><ellipse cx="282" cy="118" rx="7" ry="4.4" fill="#b388e8" transform="rotate(28 282 118)"/><rect x="273" y="112" width="4" height="12" rx="2" fill="#2b1d0e"/></g>'
    + '</svg>';
  var ROUTE = '<svg class="cm-route" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">'
    + '<path d="M88 88 H20 Q13 88 13 81 V70 Q13 63 20 63 H81 Q88 63 88 56 V45 Q88 38 81 38 H20 Q13 38 13 31 V20 Q13 13 20 13 H88" '
    + 'fill="none" stroke="rgba(138,90,34,.55)" stroke-width="1.1" stroke-dasharray="2.4 2" stroke-linecap="round"/></svg>';
  var ROTATE = '<div class="cm-rotate"><div class="cm-rotate-card"><b>駱駝大賽</b><span>請把手機轉成直向再玩</span></div></div>';

  /* ---------- 地圖 ---------- */
  function legalTile(v, pos) {
    if (pos < 2 || pos > 15) return false;
    if ((v.stacks[pos] || []).length) return false;
    if (v.tiles && v.tiles[pos]) return false;
    return [pos - 1, pos + 1].every(function (q) {
      var t = v.tiles && v.tiles[q]; return !t || t.p === N.me;
    });
  }
  function anyLegalTile(v) { for (var p = 2; p <= 15; p++) if (legalTile(v, p)) return true; return false; }
  function tileDirOf(t) { return (t.dir === 1 || t.dir === '+1' || t.dir === 'plus' || t.dir === '+') ? 1 : -1; }
  function hopTotal(ev) { return ev.value + (ev.tile ? 1 : 0); } /* 踩板再多跳一步（+1／−1） */
  function hopStacks(rawStacks) {
    /* 步進中（rawStacks 是移動後最終 stacks）：先把移動整疊（carried）抽出來。
       中途每一跳浮在該格上方經過（不併進該格的疊，免得看起來疊上去又離開）；
       最後一跳才照引擎落位併疊：正常駱駝永遠落上面（踩 ±1 板也一樣），只有黑/白逆行鑽下面。 */
    var ev = S.anim.ev, dir = isCrazy(ev.camel) ? -1 : 1, carried = ev.carried || [ev.camel];
    var step = S.anim.step, total = hopTotal(ev), last = step >= total;
    var rawPos = last ? ev.to : (ev.from || 1) + dir * step;
    var pos = Math.max(1, Math.min(16, rawPos));
    var out = {};
    Object.keys(rawStacks || {}).forEach(function (p) {
      out[p] = (rawStacks[p] || []).filter(function (c) { return carried.indexOf(c) < 0; });
    });
    var badge = step <= ev.value ? String(step) : (ev.tile.dir > 0 ? '+1' : '−1');
    if (!last) return { stacks: out, pos: pos, overlay: carried, badge: badge };
    var onTop = !isCrazy(ev.camel); /* 踩板只改落點格，上下只看移動者 */
    out[pos] = onTop ? (out[pos] || []).concat(carried) : carried.concat(out[pos] || []);
    return { stacks: out, pos: pos, overlay: null, badge: badge };
  }
  function preStacks(finalStacks, ev) {
    /* 擲骰階段顯示移動前：把 carried 從最終落點抽回原格、疊回原格剩下的駱駝上面 */
    var carried = ev.carried || [ev.camel], out = {};
    Object.keys(finalStacks || {}).forEach(function (p) {
      out[p] = (finalStacks[p] || []).filter(function (c) { return carried.indexOf(c) < 0; });
    });
    var from = Math.max(1, Math.min(16, ev.from || 1));
    out[from] = (out[from] || []).concat(carried);
    return out;
  }
  function boardHTML(v, rawStacks) {
    var hop = (S.anim && S.anim.phase === 'hop') ? hopStacks(rawStacks) : null;
    if (hop) rawStacks = hop.stacks;
    /* 衝過終點（>16）顯示在終點格、逆行退到 0 顯示在起點格，駱駝不能消失 */
    var stacks = {};
    Object.keys(rawStacks || {}).map(Number).sort(function (a, b) { return a - b; }).forEach(function (p) {
      var cell = Math.max(1, Math.min(16, p));
      stacks[cell] = (stacks[cell] || []).concat(rawStacks[p] || rawStacks[String(p)] || []);
    });
    var rankOf = {};
    (v.ranking || []).forEach(function (c, i) { rankOf[c] = i + 1; });
    var cells = VISUAL.map(function (n) {
      var stack = stacks[n] || [], cnt = stack.length;
      var leftward = n < 5 || (n > 8 && n < 13);
      var camels = stack.map(function (c) {
        var flip = isCrazy(c) ? !leftward : leftward; /* 黑白面朝逆行方向 */
        return '<div class="cm-camel cm-' + c + (flip ? ' cm-flip' : '') + '"><img src="' + img(c) + '" alt="">'
          + '<span class="cm-nm">' + BR.esc(cname(c)) + '</span></div>';
      }).join('');
      var hopHere = hop && hop.pos === n;
      var overlay = '';
      if (hopHere && hop.overlay) { /* 中途經過：整疊浮在格子上方，不併進該格的疊 */
        overlay = '<div class="cm-stack cm-hop-stack cm-s' + Math.min(hop.overlay.length, 7) + ' cm-hopping">'
          + hop.overlay.map(function (c) {
              var flip = isCrazy(c) ? !leftward : leftward;
              return '<div class="cm-camel cm-' + c + (flip ? ' cm-flip' : '') + '"><img src="' + img(c) + '" alt="">'
                + '<span class="cm-nm">' + BR.esc(cname(c)) + '</span></div>';
            }).join('') + '</div>';
      }
      var ranks = stack.filter(function (c) { return rankOf[c]; }).map(function (c) { return rankOf[c]; });
      var rank = '';
      if (ranks.length === 1) rank = '第 ' + ranks[0] + ' 名';
      else if (ranks.length > 1) rank = Math.min.apply(null, ranks) + '–' + Math.max.apply(null, ranks) + ' 名';
      /* 黑白逆行不寫字：看臉與朝向就知道，標籤不擋人 */
      var t = v.tiles && v.tiles[n], tile = '';
      if (t) { var d = tileDirOf(t);
        tile = '<div class="cm-tile ' + (d > 0 ? 'cm-plus' : 'cm-minus') + '">' + pname(t.p)
          + (d > 0 ? '加速 +1' : '減速 −1') + '</div>'; }
      var legal = S.sheet === 'tile' && myTurn() && legalTile(v, n);
      return '<div class="cm-cell' + (n >= 13 ? ' cm-toprow' : '') + (n === 16 ? ' cm-finish' : '') + (cnt >= 2 ? ' cm-stacked' : cnt === 1 ? ' cm-occupied' : '')
        + (hop && hop.pos === n ? ' cm-hop-cell' : '')
        + (legal ? ' cm-legal' : '') + '"' + (legal ? ' data-cm="cell" data-pos="' + n + '" role="button" aria-label="把板塊放在第 ' + n + ' 格"' : '') + '>'
        + '<span class="cm-num">' + n + '</span>'
        + (n === 1 ? '<span class="cm-tag">起點</span>' : n === 16 ? '<span class="cm-tag">終點</span>' : '')
        + (rank && !hopHere ? '<span class="cm-rank">' + rank + '</span>' : '')
        + (n === 16 ? '' : '<span class="cm-dir ' + ([4, 8, 12].indexOf(n) >= 0 ? 'cm-u' : leftward ? 'cm-l' : 'cm-r') + '"></span>')
        + tile + (hopHere ? '<span class="cm-step-count">' + hop.badge + '</span>' : '')
        + '<div class="cm-stack cm-s' + Math.min(cnt, 7) + (hopHere && !hop.overlay ? ' cm-hopping' : '') + '">' + camels + '</div>' + overlay + '</div>';
    }).join('');
    return '<main class="cm-board"><div class="cm-zoom" style="transform:translate(' + S.zoom.x + 'px,' + S.zoom.y + 'px) scale(' + S.zoom.s + ')">'
      + SCENE + ROUTE + '<div class="cm-track">' + cells + '</div></div>'
      + '<div class="cm-zoomctl"><button type="button" data-cm="zoom-in" aria-label="放大地圖">＋</button>'
      + '<button type="button" data-cm="zoom-out" aria-label="縮小地圖">−</button>'
      + (S.zoom.s > 1.01 ? '<button type="button" class="cm-zoom-home" data-cm="zoom-home">回到原比例</button>' : '') + '</div>'
      + (S.toast && !S.anim ? '<div class="cm-act-toast">' + S.toast + '</div>' : '')
      + (S.anim && S.anim.phase === 'roll' ? rollHTML(S.anim.ev) : '')
      + (S.anim && S.anim.phase === 'sprint' ? sprintHTML(S.anim.ev) : '')
      + '</main>';
  }

  /* 金字塔＋雙手搖（擲骰開頭）：兩隻卡通手套手握住金字塔搖一搖，骰子再從塔門掉出來 */
  function pyramidHTML() {
    var hand = '<svg viewBox="0 0 100 100"><g fill="#fff" stroke="#d9c9a8" stroke-width="3" stroke-linejoin="round">'
      + '<rect x="6" y="58" width="30" height="34" rx="8" fill="#f2b63c" stroke="#d98a16"/>'
      + '<path d="M30 88 L30 52 Q30 40 40 40 L42 26 Q43 16 51 17 Q58 18 57 28 L56 38 L58 22 Q60 12 68 14 Q75 16 73 27 L70 40 L74 28 Q77 19 84 22 Q90 25 86 35 L78 52 Q92 46 95 54 Q97 62 86 70 L66 88 Q48 96 30 88 Z"/></g></svg>';
    return '<div class="cm-pyramid-wrap"><div class="cm-hand cm-hand-l">' + hand + '</div>'
      + '<svg class="cm-pyramid" viewBox="0 0 240 190">'
      + '<defs><linearGradient id="cmpL" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffe29a"/><stop offset="1" stop-color="#e8a83e"/></linearGradient>'
      + '<linearGradient id="cmpR" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#d98a16"/><stop offset="1" stop-color="#a8640c"/></linearGradient></defs>'
      + '<polygon points="120,8 8,178 120,178" fill="url(#cmpL)"/>'
      + '<polygon points="120,8 232,178 120,178" fill="url(#cmpR)"/>'
      + '<g stroke="rgba(122,74,8,.45)" stroke-width="3"><path d="M92 52 L148 52 M70 88 L170 88 M46 124 L194 124 M24 156 L216 156"/>'
      + '<path d="M104 52 L96 88 M136 52 L144 88 M84 88 L72 124 M156 88 L168 124 M60 124 L44 156 M180 124 L196 156"/></g>'
      + '<polygon points="120,8 98,44 142,44" fill="#fff3cf" stroke="#d98a16" stroke-width="3" stroke-linejoin="round"/>'
      + '<circle cx="120" cy="30" r="8" fill="#f2b63c" stroke="#fff" stroke-width="3"/>'
      + '<path d="M102 178 L102 140 Q120 122 138 140 L138 178 Z" fill="#4a2c08" stroke="#f7d774" stroke-width="4"/>'
      + '<rect x="4" y="172" width="232" height="12" rx="6" fill="#c98a2d"/></svg>'
      + '<div class="cm-hand cm-hand-r">' + hand + '</div></div>';
  }
  function rollHTML(ev) {
    var faces = ['cm-front', 'cm-back', 'cm-right', 'cm-left', 'cm-top', 'cm-bottom-f'];
    return '<div class="cm-roll" style="--cm-die:' + ccolor(ev.camel) + '">' + pyramidHTML() + '<div class="cm-shadow"></div>'
      + '<div class="cm-bigdie"><div class="cm-cube">'
      + faces.map(function (f) {
          return '<div class="cm-f ' + f + '"><span class="cm-q">？</span><span class="cm-dnum">' + ev.value + '</span>'
            + '<img src="' + img(ev.camel) + '" alt=""></div>';
        }).join('')
      + '</div></div><div class="cm-flash"></div>'
      + '<div class="cm-result">' + pname(ev.p) + '擲骰：' + BR.esc(cname(ev.camel)) + '擲出 ' + ev.value + '！</div></div>';
  }
  function sprintHTML(ev) {
    var carried = (ev.carried || []).slice(1); /* carried 第一個是自己，後面才是背上的 */
    return '<div class="cm-sprint"><div class="cm-streaks"></div>'
      + '<img class="cm-ghost" src="' + img(ev.camel) + '" alt="" style="left:2%">'
      + '<img class="cm-ghost" src="' + img(ev.camel) + '" alt="" style="left:14%;opacity:.45">'
      + '<img class="cm-hero" src="' + img(ev.camel) + '" alt="">'
      + (carried.length ? '<img class="cm-rider" src="' + img(carried[carried.length - 1]) + '" alt="">' : '')
      + '<div class="cm-dust" style="left:26%;top:52%;width:120px;height:70px"></div>'
      + '<div class="cm-dust" style="left:14%;top:56%;width:90px;height:56px"></div>'
      + '<div class="cm-dust" style="left:38%;top:54%;width:80px;height:48px"></div>'
      + '<div class="cm-banner">' + BR.esc(cname(ev.camel)) + '衝刺！</div>'
      + '<div class="cm-sub2">擲出 ' + ev.value + '・前進 ' + ev.value + ' 格'
      + (carried.length ? '・背著' + carried.map(cname).join('、') + '一起衝' : '') + '</div></div>';
  }

  /* ---------- 玩家列／狀態列／抽屜 ---------- */
  function betsOf(v, i) { return (v.bets || []).filter(function (b) { return b.p === i; }); }
  function betChips(v, i) { /* 本段拿的下注牌全桌可見：駱駝顏色＋賠率 */
    var mine = betsOf(v, i);
    return '<span class="cm-mybets">' + (mine.length ? mine.map(function (b) {
      return '<i class="cm-chip" style="background:' + ccolor(b.camel) + '" title="' + BR.esc(cname(b.camel)) + '賠率' + b.value + '">'
        + BR.esc(shortName(b.camel)) + b.value + '</i>';
    }).join('') : '<i class="cm-chip-none">還沒拿牌</i>') + '</span>';
  }
  function allBetsHTML(v) { /* 抽屜明細：大家拿的牌 */
    return '<section class="cm-allbets"><b>大家拿的牌（本段領先下注）</b>'
      + N.who.map(function (w, i) {
          var mine = betsOf(v, i);
          return '<div class="cm-allbets-row"><span>' + pnameFull(i) + '</span>'
            + (mine.length ? betChips(v, i) : '<span class="cm-chip-none">還沒拿牌</span>') + '</div>';
        }).join('') + '</section>';
  }
  function playersHTML(v) {
    var n = N.who.length;
    return '<section class="cm-players" style="grid-template-columns:repeat(' + n + ',minmax(0,1fr))">'
      + N.who.map(function (w, i) {
          var host = N.mode !== 'solo' && w.id === N.hostId, off = !!NET.off(i);
          var turn = v.phase === 'play' && v.turn === i;
          return '<div class="cm-player' + (turn ? ' cm-turn' : '') + (turn && i === N.me ? ' cm-me-turn' : '') + '">'
            + BR.hostAvatar(BR.avatarSVG(w.avatar, 30, w.name), host, off)
            + '<b>' + pnameFull(i) + '</b><span class="cm-coins">' + (v.coins[i] || 0) + ' 金幣</span>'
            + betChips(v, i) + '</div>';
        }).join('') + '</section>';
  }
  function waitText(v) {
    if (N.lost) return BR.lostText ? BR.lostText(N.lost) : '連線中斷，正在重連…';
    if (NET.auto()) return '電腦幫你玩中';
    if (v.phase === 'legEnd') return '本段結算';
    if (v.phase === 'final') return '比賽結束';
    if (myTurn()) return '輪到你行動';
    if (N.me < 0) return '👀 觀戰中・等 ' + pname(v.turn) + ' 行動';
    return '等 ' + pname(v.turn) + ' ' + (BR.paceThink ? BR.paceThink() : '思考中')
      + '…已等 ' + (BR.thinkSecs ? BR.thinkSecs('camel/' + N.round + '/' + v.leg + '/' + v.ply + '/' + v.turn) : 0) + ' 秒';
  }
  function sheetHTML(v) {
    if (!S.sheet || S.sheetMin) return ''; /* 縮小：只留大地圖＋浮動行動鈕，sheet 內容狀態保留再打開 */
    var left = diceLeftNames(v), head = '<div class="cm-grab"></div><div class="cm-sheet-title"><b>'
      + (myTurn() ? '輪到你行動' : '選項') + '</b>'
      + '<button type="button" class="cm-sheet-min" data-cm="sheet-min">▼ 縮小看地圖</button></div>'
      + '<div class="cm-sheet-sub">本段已擲 ' + (v.rolled || []).length + '／7'
      + (left.length ? '・剩' + left.map(shortName).join('、') + '未擲' : '') + '</div>';
    var body = '';
    if (S.sheet === 'bet') {
      body = '<section class="cm-bets"><div class="cm-bets-head"><b>本段領先下注</b><span>你' + myBetsText(v) + '</span></div>'
        + '<div class="cm-betrow">' + NORMAL.map(function (c) {
            var t = ticketVal(v, c);
            return '<button type="button" class="cm-bet cm-' + c + '" data-cm="bet" data-camel="' + c + '"'
              + (t ? '' : ' disabled') + '><b>' + BR.esc(cname(c)) + '</b><span>'
              + (t ? '猜中得 ' + t : '票拿完了') + '</span></button>';
          }).join('') + '</div></section>'
        + allBetsHTML(v)
        + '<button type="button" class="cm-cancel" data-cm="sheet-actions">返回</button>';
    } else if (S.sheet === 'tile') {
      body = '<p class="cm-note">' + (S.tilePos ? '放在第 ' + S.tilePos + ' 格，要加速還是減速？'
          : '先選加速或減速，再點地圖上亮起來的格子（2～15 格、沒駱駝、旁邊沒別人的板塊）') + '</p>'
        + '<div class="cm-dirrow">'
        + '<button type="button" class="cm-dirbtn cm-plus" data-cm="tile-dir" data-v="1" aria-pressed="' + (S.tileDir === 1) + '">加速 +1</button>'
        + '<button type="button" class="cm-dirbtn cm-minus" data-cm="tile-dir" data-v="-1" aria-pressed="' + (S.tileDir === -1) + '">減速 −1</button></div>'
        + '<button type="button" class="cm-cancel" data-cm="sheet-actions">取消放板塊</button>';
    } else if (S.sheet === 'guess') {
      var kind = S.guessKind, mine = myGuessList(kind);
      body = '<div class="cm-dirrow">'
        + '<button type="button" class="cm-dirbtn cm-plus" data-cm="guess-kind" data-v="champ" aria-pressed="' + (kind === 'champ') + '">🏆 猜最終冠軍</button>'
        + '<button type="button" class="cm-dirbtn cm-minus" data-cm="guess-kind" data-v="loser" aria-pressed="' + (kind === 'loser') + '">🐢 猜最終墊底</button></div>'
        + '<p class="cm-note">' + (mine.length ? '你已猜' + (kind === 'champ' ? '冠軍' : '墊底') + '：'
            + mine.map(cname).join('、') + '。還可以再押別隻（每隻只能押一次，別人看不到你猜誰）'
            : '選一隻，猜中得 8／5／3／2／1 金幣（越早猜中越多），猜錯扣 1；五隻都可以各押一次') + '</p>'
        + '<section class="cm-bets"><div class="cm-betrow">' + NORMAL.map(function (c) {
            var has = mine.indexOf(c) >= 0;
            return '<button type="button" class="cm-bet cm-' + c + (has ? ' cm-picked' : '')
              + '" data-cm="guess-camel" data-camel="' + c + '"' + (has ? ' disabled' : '')
              + '><b>' + BR.esc(cname(c)) + '</b><span>' + (has ? '已押' : '猜它') + '</span></button>';
          }).join('') + '</div></section>'
        + '<button type="button" class="cm-cancel" data-cm="sheet-actions">返回</button>';
    } else if (myTurn()) {
      var canTile = anyLegalTile(v);
      body = '<section class="cm-actions">'
        + '<button type="button" class="cm-act cm-betbtn" data-cm="bet-open">下注領先<small>猜本段第一名</small></button>'
        + '<button type="button" class="cm-act cm-dicebtn" data-cm="roll">擲骰前進<small>隨機一隻駱駝走 1–3 格</small></button>'
        + '<button type="button" class="cm-act cm-tilebtn" data-cm="tile-open"' + (canTile ? '' : ' disabled') + '>放板塊<small>'
        + (canTile ? '加速 +1／減速 −1' : '沒地方放') + '</small></button></section>'
        + '<section class="cm-secondary cm-one">'
        + '<button type="button" class="cm-sec" data-cm="guess-open">猜最終冠軍／墊底</button></section>'
        + allBetsHTML(v); /* 聊天／邀請 Muse 移到右上角選單，行動卡變小、地圖變大 */
    } else {
      body = '<p class="cm-note">' + waitText(v) + '<br>' + diceLeftHTML(v) + '</p>'
        + (NET.auto() ? '<section class="cm-secondary cm-one">'
            + '<button type="button" class="cm-sec" data-cm="auto-off">換我玩</button></section>' : '')
        + allBetsHTML(v)
        + '<button type="button" class="cm-cancel" data-cm="sheet-close">收起</button>';
    }
    return '<section class="cm-sheet">' + head + body + '</section>';
  }
  function appHTML(v) {
    var stacks = (S.anim && S.anim.phase === 'roll') ? preStacks(v.stacks, S.anim.ev) : v.stacks;
    var sub = (N.mode === 'solo' ? '自己跟電腦玩' : BR.esc(N.roomName || ''))
      + '・第 ' + v.leg + ' 段賽程';
    var bigMap = myTurn() && S.sheet && S.sheetMin && !S.anim;
    return '<div class="cm-app' + (bigMap ? ' cm-bigmap' : '') + '">'
      + '<header class="cm-head"><button type="button" class="cm-back" data-cm="menu" aria-label="選單">‹</button>'
      + '<div class="cm-title"><b>駱駝大賽</b><span>' + sub + '</span></div>'
      + '<div class="cm-voice cm-voice-slot"></div>'
      + '<span class="cm-count" data-cm-count></span>'
      + '<button type="button" class="cm-menu-btn" data-cm="menu" aria-label="選單">☰</button></header>'
      + playersHTML(v)
      + boardHTML(v, stacks)
      + '<section class="cm-bottom" style="' + ((S.sheet && !S.sheetMin) || bigMap ? 'display:none' : '') + '">'
      + '<div class="cm-info"><b id="cm-wait-main">' + waitText(v) + '</b>'
      + '<span class="cm-diceleft-row">' + diceLeftHTML(v) + '</span></div>'
      + '<button type="button" class="cm-btn-act" data-cm="options">選項</button></section>'
      + sheetHTML(v)
      + (bigMap ? '<button type="button" class="cm-fab" data-cm="sheet-open" aria-label="輪到你行動，點按打開行動卡，可拖曳移動位置"><b>🎲 輪到你・行動</b><span>'
          + (S.sheet === 'tile' && S.tilePos && !S.tileDir ? '已選第 ' + S.tilePos + ' 格，點我選加速／減速'
            : S.sheet === 'tile' ? '放板塊中，點我繼續' : S.sheet === 'bet' ? '下注中，點我繼續'
            : S.sheet === 'guess' ? '猜冠軍／墊底中，點我繼續' : '先看地圖，點我選動作・可拖曳') + '</span></button>' : '')
      + (v.phase === 'legEnd' && !S.anim ? legHTML(v) : '')
      + '</div>';
  }

  /* ---------- 段結算 ---------- */
  function legHTML(v) {
    var r = v.legResult || {}, delta = r.delta || [];
    var rollC = r.rollCoins || [], tileC = r.tileCoins || [];
    var coins = r.coins || v.coins || [];
    var acks = (N.legAck && N.legAck.acks) || {};
    function ackState(i) {
      var w = N.who[i] || {};
      if (w.ai) return '🤖 電腦自動確認';
      if (NET.off(i)) return '🤖 斷線代打確認';
      return acks[i] ? '✅ 已確認' : '⏳ 還沒確認';
    }
    var rank = r.ranking || v.ranking || [];
    var medals = ['🥇', '🥈', '🥉', '4️⃣', '5️⃣'];
    var rankLine = rank.length ? '<div class="cm-leg-rank">' + rank.map(function (c, i) {
      return '<span>' + medals[i] + ' ' + BR.esc(cname(c)) + '</span>';
    }).join('') + '</div>' : '';
    var order = N.who.map(function (w, i) { return i; })
      .sort(function (a, b) { return (coins[b] || 0) - (coins[a] || 0) || a - b; });
    var rows = order.map(function (i, pos) {
      var w = N.who[i];
      var bets = (r.detail || v.bets || []).filter(function (b) { return b.p === i; });
      var parts = [];
      parts.push(bets.length ? '下注 ' + bets.map(function (b) {
        var d = b.delta != null ? b.delta
          : b.camel === r.leader ? b.value : b.camel === r.second ? 1 : -1;
        return shortName(b.camel) + b.value + '→' + signed(d);
      }).join('、') : '沒下注');
      if (rollC[i]) parts.push('擲骰 +' + rollC[i]);
      if (tileC[i]) parts.push('板塊 +' + tileC[i]);
      var total = (delta[i] || 0) + (rollC[i] || 0) + (tileC[i] || 0);
      return '<div class="cm-rowline cm-leg-row">' + BR.avatarSVG(w.avatar, 28, w.name)
        + '<span class="cm-grow"><b>' + (pos + 1) + '. ' + pnameFull(i) + '</b>・' + BR.esc(parts.join('・'))
        + '<small class="cm-ack-state">' + ackState(i) + '</small></span>'
        + '<span class="cm-leg-total"><span class="' + numClass(total) + '">本段 ' + signed(total) + '</span>'
        + '<small>餘額 ' + (coins[i] || 0) + ' 金幣</small></span></div>';
    }).join('');
    var iAcked = N.me >= 0 && (acks[N.me] || (N.who[N.me] && N.who[N.me].ai) || NET.off(N.me));
    var btn = N.me < 0 ? '<p class="cm-waitline">觀戰中，等大家確認…</p>'
      : iAcked ? '<button type="button" class="cm-bigbtn" disabled>✅ 已確認，等其他人確認…</button>'
      : '<button type="button" class="cm-bigbtn" data-cm="leg-ack">✅ 確認，看完了</button>';
    return '<div class="cm-overlay"><div class="cm-legcard"><h2>第 ' + v.leg + ' 段結算</h2>'
      + '<div class="cm-leg-camels">'
      + (r.leader ? '<figure><img src="' + img(r.leader) + '" alt=""><figcaption>🥇 領先：' + BR.esc(cname(r.leader)) + '</figcaption></figure>' : '')
      + (r.second ? '<figure><img src="' + img(r.second) + '" alt=""><figcaption>🥈 第二：' + BR.esc(cname(r.second)) + '</figcaption></figure>' : '')
      + '</div>' + rankLine
      + '<p class="cm-leg-sub">押中領先照票面得金幣，押中第二得 1，押錯扣 1；擲骰與板塊被踩各 +1</p>'
      + rows
      + '<p class="cm-leg-sub">所有真人都按確認，才進下一段</p>' + btn
      + '</div></div>';
  }

  /* ---------- 最終結算：選擇／翻牌／完成 ---------- */
  function flipList(f, mode) {
    /* 兩副牌分開翻、不可混：先看冠軍＝只翻冠軍押注牌，翻完過場（switch）再翻墊底押注牌；先看墊底反之。
       每副內從最後押的人開始翻、最先押的最後翻（與 camel-net flipList 同序，idx 對齊） */
    var champ = (f.champBets || []).slice().reverse().map(function (b) { return { kind: 'champ', b: b }; });
    var loser = (f.loserBets || []).slice().reverse().map(function (b) { return { kind: 'loser', b: b }; });
    var first = mode === 'loserFirst' ? loser : champ, second = mode === 'loserFirst' ? champ : loser;
    return first.length && second.length ? first.concat([{ kind: 'switch' }], second) : first.concat(second);
  }
  function finalHTML(v) {
    var f = v.final, reveal = N.reveal || { stage: 'done' }, stage = reveal.stage || 'done';
    var head = '<h1>🏁 比賽結束！</h1>';
    if (stage === 'choice') {
      var boss = NET.boss();
      return '<div class="cm-final"><div class="cm-final-in">' + head
        + '<div class="cm-final-sub">' + (boss ? '結算揭曉，要先看哪一個？' : '等房主選先看哪一個…') + '</div>'
        + '<button type="button" class="cm-choice-card" data-cm="reveal" data-v="champFirst"' + (boss ? '' : ' disabled') + '>'
        + '<img src="' + asset('cardChamp') + '" alt=""><span class="cm-choice-txt"><b>🏆 先看冠軍</b>'
        + '<span>先翻冠軍押注牌，翻完再翻墊底牌</span></span></button>'
        + '<button type="button" class="cm-choice-card" data-cm="reveal" data-v="loserFirst"' + (boss ? '' : ' disabled') + '>'
        + '<img src="' + asset('cardLoser') + '" alt=""><span class="cm-choice-txt"><b>🐢 先看墊底</b>'
        + '<span>先翻墊底押注牌，翻完再翻冠軍牌</span></span></button>'
        + (boss ? '<button type="button" class="cm-skipbtn" data-cm="reveal" data-v="skip">⏩ 跳過，全部直接公開</button>' : '')
        + '<div class="st-voice cm-voice-slot"></div>'
        + '</div></div>';
    }
    if (stage === 'flip') {
      var list = flipList(f, reveal.mode), idx = Math.min(reveal.idx || 0, list.length);
      var firstKind = reveal.mode === 'loserFirst' ? 'loser' : 'champ';
      var secondKind = firstKind === 'champ' ? 'loser' : 'champ';
      var decks = { champ: list.filter(function (x) { return x.kind === 'champ'; }),
                    loser: list.filter(function (x) { return x.kind === 'loser'; }) };
      var hasSwitch = decks[firstKind].length && decks[secondKind].length;
      var boundary = decks[firstKind].length;
      /* idx 落點：<boundary 翻第一副；==boundary 第一副翻完、等過場；>boundary 已換第二副 */
      var atSwitch = hasSwitch && idx === boundary;
      var curKind = hasSwitch && idx > boundary ? secondKind : firstKind;
      var curDeck = decks[curKind];
      var curFlippedN = curKind === firstKind ? Math.min(idx, boundary) : idx - boundary - 1;
      var curFlipped = curDeck.slice(0, curFlippedN), curRest = curDeck.slice(curFlippedN);
      var flippedCards = list.slice(0, idx).filter(function (x) { return x.b; });
      var restCards = list.slice(idx).filter(function (x) { return x.b; });
      var kindName = function (k) { return k === 'champ' ? '冠軍' : '墊底'; };
      var kindIcon = function (k) { return k === 'champ' ? '🏆' : '🐢'; };
      var bank = N.who.map(function (w, i) {
        var all = (f.champBets || []).concat(f.loserBets || []).filter(function (b) { return b.p === i; });
        var totalDelta = all.reduce(function (s, b) { return s + b.delta; }, 0);
        var start = (f.coins[i] || 0) - totalDelta;
        var got = flippedCards.filter(function (x) { return x.b.p === i; })
          .reduce(function (s, x) { return s + x.b.delta; }, 0);
        var hasFlipped = flippedCards.some(function (x) { return x.b.p === i; });
        var hasRest = restCards.some(function (x) { return x.b.p === i; });
        var now = start + got;
        var note = !all.length ? '沒押' : hasRest && !hasFlipped ? '還沒翻'
          : (got ? signed(got) : '0') + (hasRest ? '・還有沒翻' : '');
        return '<div class="cm-bank-one' + (hasFlipped && got > 0 ? ' cm-gain' : hasFlipped && got < 0 ? ' cm-lose' : '') + '">'
          + BR.avatarSVG(w.avatar, 30, w.name) + '<b>' + pnameFull(i) + '</b>'
          + '<span class="cm-bank-coins">' + (hasFlipped ? start + ' → ' + now : now) + '</span>'
          + '<small class="' + (got > 0 ? 'cm-gain-t' : got < 0 ? 'cm-lose-t' : '') + '">' + note + '</small></div>';
      }).join('');
      /* 只列現在這副已翻的牌，另一副不混進來 */
      var rows = curFlipped.map(function (x, k) {
        return '<div class="cm-rowline">' + BR.avatarSVG((N.who[x.b.p] || {}).avatar, 28, (N.who[x.b.p] || {}).name)
          + '<span class="cm-grow">' + kindName(curKind) + '牌第 ' + (k + 1) + ' 張：'
          + pname(x.b.p) + '押' + BR.esc(cname(x.b.camel)) + '</span>'
          + '<span class="' + numClass(x.b.delta) + '">' + (x.b.hit ? '押中 ' : '押錯 ') + signed(x.b.delta) + '</span></div>';
      }).join('');
      var ranking = (f.ranking || []).slice();
      var rankLine = ranking.length
        ? '<div class="cm-final-sub">名次公佈（' + (firstKind === 'champ' ? '墊底→冠軍' : '冠軍→墊底') + '）：'
          + (firstKind === 'champ' ? ranking.reverse() : ranking).map(function (c) { return BR.esc(cname(c)); }).join(' → ') + '</div>'
        : '';
      var title = atSwitch
        ? kindIcon(curKind) + ' ' + kindName(curKind) + '牌翻完了！'
        : kindIcon(curKind) + ' 現在翻：' + kindName(curKind) + '押注牌';
      var sub = atSwitch
        ? '接下來換翻' + kindName(secondKind) + '押注牌（' + decks[secondKind].length + ' 張）'
        : kindName(curKind) + '牌已翻 ' + curFlippedN + '／' + curDeck.length + ' 張・最後押的先翻'
          + (hasSwitch && curKind === firstKind ? '・翻完再換' + kindName(secondKind) + '牌' : '');
      var btnLabel = atSwitch ? '開始翻' + kindName(secondKind) + '押注牌 ▶'
        : restCards.length === 1 ? '翻開最後一張！'
        : '翻下一張' + kindName(curKind) + '牌';
      return '<div class="cm-final"><div class="cm-final-in">'
        + '<div class="cm-deck-banner"><img src="' + asset(curKind === 'champ' ? 'cardChamp' : 'cardLoser') + '" alt="">'
        + '<span>' + title + '</span></div>'
        + '<div class="cm-final-sub">' + sub + '</div>' + rankLine
        + '<div class="cm-bank">' + bank + '</div>'
        + (curKind === secondKind && hasSwitch
            ? '<div class="cm-deck-done">✅ ' + kindName(firstKind) + '牌已翻完（' + decks[firstKind].length + ' 張）</div>' : '')
        + (rows || '<div class="cm-flip-hidden">？？？ ' + kindName(curKind) + '牌還沒開始翻 ？？？</div>')
        + (!atSwitch && curRest.length
            ? '<div class="cm-flip-hidden">？？？ ' + kindName(curKind) + '牌還有 ' + curRest.length + ' 張還沒翻 ？？？</div>' : '')
        + (NET.boss()
            ? '<button type="button" class="cm-bigbtn" data-cm="flip">' + btnLabel + '</button>'
            : '<p class="cm-waitline" style="text-align:center">'
              + (atSwitch ? '等房主開始翻' + kindName(secondKind) + '牌…' : '等房主翻' + kindName(curKind) + '牌…') + '</p>')
        + '<div class="st-voice cm-voice-slot"></div>'
        + '</div></div>';
    }
    /* done：照 settle.png */
    function betCard(kind, camel, title) {
      var bets = (kind === 'champ' ? f.champBets : f.loserBets) || [], hitN = 0, seen = {};
      var rows = bets.map(function (b) {
        seen[b.p] = 1;
        var label = b.hit ? '第' + (b.hitOrder || ++hitN) + '個押' : '押' + shortName(b.camel);
        return '<div class="cm-rowline">' + BR.avatarSVG((N.who[b.p] || {}).avatar, 28, (N.who[b.p] || {}).name)
          + '<span class="cm-grow">' + pname(b.p) + ' ' + BR.esc(label) + '</span>'
          + '<span class="' + numClass(b.delta) + '">' + signed(b.delta) + ' 金幣</span></div>';
      }).join('');
      rows += N.who.map(function (w, i) {
        if (seen[i]) return '';
        return '<div class="cm-rowline">' + BR.avatarSVG(w.avatar, 28, w.name)
          + '<span class="cm-grow">' + pname(i) + ' 沒押' + (kind === 'champ' ? '冠軍' : '墊底') + '</span>'
          + '<span class="cm-zero-num">0</span></div>';
      }).join('');
      return '<div class="cm-card"><h2>' + title + BR.esc(cname(camel)) + '</h2>'
        + '<div class="cm-card-row"><img class="cm-card-camel" src="' + img(camel) + '" alt="">'
        + '<div class="cm-card-bets">' + rows + '</div></div></div>';
    }
    var order = (f.order && f.order.length ? f.order
      : N.who.map(function (w, i) { return i; }).sort(function (a, b) { return (f.coins[b] || 0) - (f.coins[a] || 0); }));
    var medals = ['🥇', '🥈', '🥉'];
    var hits = function (list, i) { return (list || []).filter(function (b) { return b.p === i && b.hit; }).length; };
    var rankRows = order.map(function (i, k) {
      return '<div class="cm-rowline cm-final-row"' + (i === N.me ? ' style="border-color:#d98a16;background:#fff3cf"' : '') + '>'
        + '<span class="cm-medal">' + (medals[k] || (k + 1)) + '</span>'
        + BR.avatarSVG(N.who[i].avatar, 28, N.who[i].name)
        + '<span class="cm-grow">' + pnameFull(i)
        + '<small class="cm-final-stats">🏆 猜中冠軍 ' + hits(f.champBets, i) + ' 次・🐢 猜中墊底 ' + hits(f.loserBets, i)
        + ' 次・累計勝 ' + ((N.wins && N.wins[N.who[i].id]) || 0) + ' 局</small></span>'
        + '<span class="cm-plus-num">' + (f.coins[i] || 0) + ' 金幣</span></div>';
    }).join('');
    var again = N.mode === 'solo' || NET.boss()
      ? '<button type="button" class="cm-again" data-cm="again">再來一局</button>'
      : '<button type="button" class="cm-again" disabled>等房主再來一局</button>';
    return '<div class="cm-final"><div class="cm-final-in">' + head
      + '<div class="cm-final-sub">' + BR.esc(cname(f.champ)) + '衝過終點，結算金幣</div>'
      + betCard('champ', f.champ, '🏆 冠軍：')
      + betCard('loser', f.loser, '🐢 墊底：')
      + '<div class="cm-card"><h2>💰 最終金幣排名</h2>' + rankRows + '</div>'
      + '<div class="cm-final-btns">' + again
      + '<button type="button" class="cm-home" data-cm="hall">回大廳</button></div>'
      + (N.mode !== 'solo'
          ? '<div class="cm-final-subrow"><button type="button" data-cm="invite">🤖 邀請 Muse</button>'
            + '<button type="button" data-cm="chat">聊天</button></div>'
            + '<div class="st-voice cm-voice-slot"></div>' : '')
      + '</div></div>';
  }

  /* ---------- 動畫 ---------- */
  function clearAnim() {
    S.animTimers.forEach(clearTimeout); S.animTimers = []; S.anim = null; S.animUntil = 0;
  }
  function startAnim(ev) {
    clearAnim();
    S.sheet = ''; S.sheetMin = false; S.tilePos = 0;
    S.anim = { ev: ev, phase: 'roll', snapshot: S.prevStacks, step: 0 };
    S.animUntil = Date.now() + 2050 + hopTotal(ev) * 650 + 950;
    diceSound();
    S.animTimers.push(setTimeout(function () {
      if (!S.active || !S.anim) return;
      hopStep(1);
    }, 2050));
    draw(true); /* 馬上畫神秘骰＋移動前快照（一般 draw 會被動畫擋下） */
  }
  function hopStep(k) {
    if (!S.active || !S.anim) return;
    var ev = S.anim.ev;
    if (k > hopTotal(ev)) { /* 跳完步數（含踩板那一步）：衝刺特效（不蓋步數，步數已跳完）或結束 */
      var sprint = ev.value === 3 || (ev.carried && ev.carried.length > 1);
      if (sprint) {
        S.anim.phase = 'sprint';
        draw(true);
        S.animTimers.push(setTimeout(function () { finishAnim(); }, 950));
      } else finishAnim();
      return;
    }
    S.anim.phase = 'hop'; S.anim.step = k;
    draw(true);
    S.animTimers.push(setTimeout(function () { hopStep(k + 1); }, 650));
  }
  function finishAnim() {
    clearAnim();
    if (S.pendingEv) { var ev = S.pendingEv; S.pendingEv = null; startAnim(ev); }
    draw(true);
  }
  function evText(ev) {
    var who = pname(ev.p);
    if (ev.type === 'bet') return who + '下注' + cname(ev.camel) + '（猜中得 ' + ev.value + '）';
    if (ev.type === 'tile') return who + '在第 ' + ev.pos + ' 格放了' + (ev.dir > 0 ? '加速板 +1' : '減速板 −1');
    if (ev.type === 'guess') return who + '猜了最終' + (ev.kind === 'champ' ? '冠軍' : '墊底');
    return '';
  }
  function showToast(text, ms) {
    if (!text) return;
    S.toast = BR.esc(text);
    clearTimeout(S.toastTimer);
    S.toastTimer = setTimeout(function () { S.toast = null; draw(true); }, ms || 2600);
    draw(true);
  }
  function clearToast() { clearTimeout(S.toastTimer); S.toast = null; }
  function checkEvent() {
    var v = N.v, ev = v && v.lastEvent;
    if (!ev || ev.seq == null) return;
    if (S.lastSeq === null) { S.lastSeq = ev.seq; return; } /* 進房／重連不重播舊事件 */
    if (ev.seq === S.lastSeq) return;
    S.lastSeq = ev.seq;
    if (!S.active) return;
    if (ev.type !== 'roll') { showToast(evText(ev)); return; }
    clearToast();
    if (S.anim) { S.pendingEv = ev; return; }
    startAnim(ev);
  }

  /* ---------- 畫面主繪 ---------- */
  function voiceHome() { var bar = $('voice-bar-camel'), home = $('cm-voice-home'); if (bar && home) home.appendChild(bar); }
  function draw(force) {
    if (!S.active) return;
    if (S.fabDrag) return; /* 拖曳浮動鈕中不重繪，放開後 draw(true) 補畫 */
    if (S.anim && Date.now() < S.animUntil && !force) return; /* 動畫中不重繪，結束時 finishAnim 會畫 */
    var v = N.v, root = $('cm-root'); if (!root) return;
    voiceHome();
    if (!v || !N.mode || N.phase === 'room') {
      root.innerHTML = ROTATE + '<div class="cm-empty">🐪 駱駝大賽</div>';
      return;
    }
    if (myTurn() && !S.anim) {
      var key = N.round + '/' + v.leg + '/' + v.ply + '/' + v.turn;
      if (S.turnKey !== key) { S.turnKey = key; S.sheet = 'actions'; S.sheetMin = true; S.tilePos = 0; S.tileDir = 0; }
      else if (S.sheet === 'wait') { S.sheet = 'actions'; S.sheetMin = true; }
      /* 預設大地圖＋浮動行動鈕：先看情勢，要行動再按開，不自動彈卡壓地圖 */
    } else if (!myTurn() && ['actions', 'bet', 'tile', 'guess'].indexOf(S.sheet) >= 0) {
      S.sheet = ''; S.sheetMin = false; S.tilePos = 0;
    }
    root.innerHTML = ROTATE + (v.phase === 'final' && v.final && !S.anim ? finalHTML(v) : appHTML(v));
    placeFab();
    if (v.phase === 'play' && v.ply === 0 && N.gid && S.seatToastFor !== N.gid && !S.anim) {
      S.seatToastFor = N.gid; /* 開局抓位提示：順序照玩家列，誰先行動 */
      var order = N.who.map(function (w, i) { return (w.name || '') + (i === N.me ? '（你）' : ''); }).join(' → ');
      showToast('🎲 抓位完成：' + order + '，' + ((N.who[v.turn] || {}).name || '') + '先行動', 3800);
      return;
    }
    if (!S.anim) S.prevStacks = JSON.parse(JSON.stringify(v.stacks || {}));
    if (!S.panel) {
      var slot = root.querySelector('.cm-voice-slot'), bar = $('voice-bar-camel');
      if (slot && bar) slot.appendChild(bar);
    }
    if (BR.updateVoiceUI) BR.updateVoiceUI();
    tickText(); bgmSync();
  }
  function tickText() {
    if (!S.active) return;
    var t = Math.ceil(NET.left() / 1000), on = t > 0 && N.phase === 'playing';
    document.querySelectorAll('#camel [data-cm-count]').forEach(function (el) {
      el.textContent = on ? t : '';
      el.classList.toggle('low', on && t <= 10);
    });
    var w = $('cm-wait-main');
    if (w && N.v) w.textContent = waitText(N.v);
  }

  /* ---------- 面板（照 bluff.js 模式） ---------- */
  function showPanel(html) {
    voiceHome();
    $('cm-panel').innerHTML = '<div class="st-card">' + html + '</div>';
    var slot = $('cm-panel').querySelector('.st-voice');
    if (slot) slot.appendChild($('voice-bar-camel'));
    $('cm-panel').classList.remove('hidden'); S.panel = true;
    if (BR.updateVoiceUI) BR.updateVoiceUI();
  }
  function hidePanel() {
    voiceHome(); $('cm-panel').classList.add('hidden'); S.panel = false; S.page = '';
    draw(true);
  }
  function choices(kind, now, list) {
    return '<div class="st-choices cm-c' + list.length + '">' + list.map(function (o) {
      return '<button data-cm="' + kind + '" data-v="' + o[0] + '" aria-pressed="'
        + (String(now) === String(o[0])) + '">' + o[1] + '</button>';
    }).join('') + '</div>';
  }
  function aiHTML(n, min, max) {
    return '<b>電腦</b><div class="cm-num-ctl"><button data-cm="ai" data-v="-1"'
      + (n <= min ? ' disabled' : '') + ' aria-label="少一個電腦">−</button><span>' + n + ' 個</span>'
      + '<button data-cm="ai" data-v="1"' + (n >= max ? ' disabled' : '') + ' aria-label="多一個電腦">+</button></div>';
  }
  var SUB = '<div class="st-sub"><button data-cm="help">玩法說明</button><button data-cm="avatar">換人物</button></div>'
    + '<div class="st-sub"><button data-cm="hall">回大廳</button></div>';
  function showReady() {
    S.page = 'ready'; draw(true);
    showPanel('<h2>駱駝大賽</h2>'
      + (NET.saved() ? '<button class="btn btn-mint" data-cm="resume-net">▶ 回到剛剛的連線房間</button>' : '')
      + (NET.saved(true) ? '<button class="btn btn-blue" data-cm="resume">▶ 繼續上一局</button>' : '')
      + '<button class="btn btn-mint" data-cm="rooms">連線跟家人玩</button>'
      + '<button class="btn btn-pink" data-cm="setup">自己跟電腦玩</button>' + SUB);
  }
  function showSetup() {
    S.page = 'setup'; var p = pref();
    showPanel('<h2>跟電腦玩</h2><div class="cm-set">' + aiHTML(p.ai, 1, 5)
      + '<b>厲害</b>' + choices('level', p.level, Object.keys(LV).map(function (k) { return [k, LV[k]]; }))
      + '</div><button class="btn btn-pink" data-cm="solo">開始</button>'
      + '<div class="st-sub"><button data-cm="ready">返回</button></div>');
  }
  function help(back) {
    showPanel('<h2>玩法說明</h2><div class="st-help cm-help">'
      + '<p>五隻駱駝賽跑，還有<b>黑、白兩隻逆行駱駝</b>往回跑。先衝過第 16 格的正常駱駝是冠軍，跑最後的是墊底。</p>'
      + '<p><b>輪到你，三選一：</b></p>'
      + '<p>🎫 <b>下注領先：</b>猜這一段結束誰領先。票面 5／3／2，先拿的得越多；押中第二名得 1，押錯扣 1。</p>'
      + '<p>🎲 <b>擲骰前進：</b>隨機一隻還沒擲過的駱駝走 1–3 格（黑白往回走）。七顆骰子擲完，這一段就結算。</p>'
      + '<p>🪧 <b>放板塊：</b>放在 2～15 格的空格，踩到的駱駝加速 +1 或減速 −1；不能放在駱駝或別人板塊旁邊。</p>'
      + '<p><b>疊背：</b>駱駝走到別隻身上會疊上去，<b>上面的比較領先</b>；下面的動，上面的跟著一起走。</p>'
      + '<p>🏆 <b>猜最終冠軍／墊底：</b>也可以用一回合猜整場誰冠軍、誰墊底，越早猜中得越多（8／5／3／2／1），猜錯扣 1。五隻駱駝每隻冠軍、墊底各可押一次，可以多次押不同駱駝，押了不能改，別人看不到。</p>'
      + '<p>比賽結束先選揭曉方式，一張一張翻押注牌，最後看金幣排名，<b>金幣最多的人贏</b>。</p>'
      + '<p><b>要暫時離開：</b>選單按「開啟代打」，電腦會幫你玩；回來按「換我玩」就接手。這款只能直向玩。</p></div>'
      + '<button class="btn btn-pink" data-cm="' + back + '">知道了</button>');
  }
  function menu() {
    if (N.phase !== 'playing' && N.phase !== 'over') return;
    S.page = 'menu';
    var net = N.mode !== 'solo', play = N.me >= 0;
    showPanel('<h2>選單</h2>' + BR.hostLine(N)
      + '<button class="btn btn-pink" data-cm="close">繼續玩</button>'
      + '<button class="btn btn-mint" data-cm="chat">💬 聊天</button>'
      + '<button class="btn btn-mint" data-cm="invite"' + (net ? '' : ' disabled') + '>🤖 邀請 Muse'
      + (net ? '' : '（連線房間才能邀請）') + '</button>'
      + (NET.canAuto() ? '<button class="btn btn-mint" data-cm="auto">'
          + (NET.auto() ? '🤖 取消代打（換我玩）' : '🤖 開啟代打') + '</button>' : '')
      + (net ? '<div class="st-voice"></div>' : '')
      + '<div class="st-sub"><button data-cm="music">音樂：' + (BR.state.musicOn ? '開' : '關') + '</button>'
      + '<button data-cm="sfx">音效：' + (BR.state.sfxOn ? '開' : '關') + '</button></div>'
      + '<div class="st-sub"><button data-cm="help">玩法說明</button>'
      + (NET.isHost() && N.phase === 'playing' ? '<button data-cm="stop">結束這一局</button>' : '') + '</div>'
      + '<div class="st-sub"><button data-cm="hall">'
      + (!net ? '離開（下次可以繼續）' : NET.isHost() ? (BR.hasOthers(N) ? '離開（換別人當房主）' : '關閉房間')
          : play ? '離開（電腦代打）' : '離開房間') + '</button></div>');
  }
  function showRooms() {
    S.page = 'rooms'; var list = NET.rooms(), max = E.MAX || 6;
    showPanel('<h2>連線跟家人玩</h2><p>2～6 個人，人不夠可以加電腦。</p><div class="st-rooms">'
      + (list.length ? list.map(function (r) {
          return '<div><span><b>' + BR.esc(r.name) + '</b>' + r.humans + ' 人・'
            + (r.playing ? '正在玩' : '等人加入') + '</span>'
            + '<button data-cm="join" data-room="' + BR.esc(r.roomId) + '"'
            + (r.humans >= max ? ' disabled' : '') + '>'
            + (r.humans >= max ? '滿了' : r.playing ? '進去看' : '加入') + '</button></div>';
        }).join('')
        : BR.linked() ? '<p>現在沒有房間，開一間等家人進來吧。<br>房主的手機要停在房間畫面、不要關螢幕，這裡才看得到。</p>'
          : '<p><b>連線中，等一下…</b><br>連上後房間會自己出現；等很久都沒有，請把遊戲關掉重開。</p>')
      + '</div><button class="btn btn-pink" data-cm="create">開新房間</button>'
      + '<div class="st-sub"><button data-cm="ready">返回</button></div>');
  }
  function onRooms() {
    var list = NET.rooms(), el = $('hall-camel-meta');
    if (el) el.textContent = list.length ? list.length + ' 間房間・可以加入' : '';
    if (!S.active || S.page !== 'rooms' || N.mode) return;
    var sig = JSON.stringify(list.map(function (r) { return [r.roomId, r.name, r.humans, r.playing]; }).concat(BR.linked()));
    if (sig !== S.roomSig) { S.roomSig = sig; showRooms(); }
  }
  function seatsHTML() {
    return '<div class="st-seats cm-list">' + N.seats.map(function (s) {
        var n = N.wins[s.id];
        return '<div class="' + (s.on ? '' : 'off') + '">'
          + BR.hostAvatar(BR.avatarSVG(s.avatar, 38, s.name), s.id === N.hostId)
          + '<span>' + BR.esc(s.name) + '</span><small>' + (!s.on ? '斷線' : '準備好了')
          + (n ? '・贏 ' + n + ' 局' : '') + '</small></div>';
      }).join('')
      + (N.ai ? '<div><i>🤖</i><span>電腦</span><small>' + N.ai + ' 個</small></div>' : '')
      + (N.seats.length + N.ai < 2 ? '<div class="empty"><span>空位</span></div>' : '') + '</div>';
  }
  function startHTML(text) {
    var n = N.seats.filter(function (s) { return s.on; }).length + N.ai;
    if (!NET.isHost()) return '<p class="st-wait">' + (!N.joined ? '正在進房間…'
      : N.lost ? (BR.lostText ? BR.lostText(N.lost) : '連線中斷，正在重連…') : '等房主按開始') + '</p>'
      + (N.ai ? '<p class="st-wait">電腦難度：' + LV[N.level] + '</p>' : '');
    return '<div class="cm-set">' + aiHTML(N.ai, 0, (E.MAX || 6) - N.seats.length)
      + '<b>厲害</b>' + choices('level', N.level, Object.keys(LV).map(function (k) { return [k, LV[k]]; }))
      + '</div>'
      + '<button class="btn btn-pink" data-cm="net-start"' + (n < 2 ? ' disabled' : '') + '>'
      + (n < 2 ? '等家人進來' : text) + '</button>' + BR.awakeHint();
  }
  function roomSub() {
    return '<div class="st-voice"></div><div class="st-sub"><button data-cm="invite">🤖 邀請 Muse</button>'
      + '<button data-cm="help">玩法說明</button></div><div class="st-sub"><button data-cm="avatar">換人物</button>'
      + '<button data-cm="hall">離開房間</button></div>';
  }
  function inviteText() {
    var host = N.seats.filter(function (x) { return x.id === N.hostId; })[0];
    var hostName = host ? host.name : String(N.roomName || '').replace(/的房間$/, '');
    var pace = BR.invitePace ? BR.invitePace() : 'fast';
    return '請你進歡樂遊戲館陪玩，當一個玩家。\n'
      + '遊戲：駱駝大賽\n房主：' + hostName + '\n房間名稱：' + N.roomName + '\n'
      + '陪玩速度：' + (pace === 'serious' ? '🧠 認真' : '⚡ 快速') + '\n\n做法：\n'
      + '1. 第一次先把遊戲專案 clone 到你的 workspace：git clone https://github.com/blueair0825-dev/taiwan-mahjong-game（已經有了就 git pull 更新）。\n'
      + '2. 進 taiwan-mahjong-game/tools/muse-player，先 npm install（裝過可跳過），再背景啟動：node bot.js --game camel --room-name "' + N.roomName + '" --host-name "' + hostName + '" --pace ' + pace + ' --name "你自己的名字"。\n'
      + '3. 用同資料夾的 cmd.js 操作：node cmd.js wait 等輪到你，看 state 的駱駝位置、名次、剩票與大家金幣，自己決定下注領先（cmd bet <駱駝>）、擲骰前進（cmd roll）、放板塊（cmd tile <格> <+1 或 -1>）或猜最終冠軍／墊底（cmd guess champ <駱駝>／cmd guess loser <駱駝>）。細節看 tools/muse-player/CAMEL.md。\n'
      + '4. 每一步自己想。疊在別隻背上的駱駝比較領先、會被背著走；黑白是逆行駱駝往回跑，不要押牠們。\n'
      + '5. 這次邀請只玩這一間房：房主離開、房間關閉，或這局結束房主不再開下一局，你就離開房間回大廳、結束小程式（node cmd.js leave，然後 quit），不要跟去其他房間，等下一次邀請再進來。房主關房或房間結束時小程式會自己退出，你把 state 裡的原因告訴我即可。\n'
      + '6. 同名房間有兩間時，小程式會驗房主、進最新開的那間；找不到房間它找滿 90 秒會停下來，你把原因告訴我，不要亂進別人的房。這段提示詞如果缺遊戲、房主或房間名稱，先問我重新複製，不要自己猜。';
  }
  function showInvite() {
    S.page = 'invite';
    showPanel('<h2>邀請 Muse</h2><p>複製下面這段，貼到你自己的 Muse 對話框，<br>它就會自己進來這間房陪玩。</p>'
      + (BR.paceHTML ? BR.paceHTML() : '')
      + '<textarea id="cm-invite-text" class="cm-invite-text" readonly aria-label="邀請 Muse 的提示詞" style="width:100%;min-height:150px"></textarea>'
      + '<p id="cm-invite-note"></p>'
      + '<button class="btn btn-pink" data-cm="copy-invite">複製提示詞</button>'
      + '<div class="st-sub"><button data-cm="invite-back">回到房間</button></div>');
    $('cm-invite-text').value = inviteText();
    if (BR.bindPace) BR.bindPace(function () { $('cm-invite-text').value = inviteText(); });
  }
  function copyInvite(b) {
    var ta = $('cm-invite-text'), note = $('cm-invite-note'), text = ta.value;
    var done = function () { b.textContent = '已複製，再複製一次'; BR.toast('提示詞複製好了');
      if (BR.inviteWait) BR.inviteWait(note, function () { return N.seats.map(function (x) { return x.id; }); });
      else note.textContent = '✅ 複製好了，去貼給你的 Muse 吧'; };
    var manual = function () { ta.focus(); ta.select(); ta.setSelectionRange(0, text.length);
      note.textContent = '自動複製失敗，文字已選好，請長按複製'; };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, function () {
      try { ta.focus(); ta.select(); if (document.execCommand('copy')) done(); else manual(); } catch (e) { manual(); }
    });
    else { try { ta.focus(); ta.select(); if (document.execCommand('copy')) done(); else manual(); } catch (e) { manual(); } }
  }
  function showRoom() {
    if (BR.seatWatch) BR.seatWatch(N.seats);
    S.page = 'room'; draw(true);
    showPanel('<h2>' + BR.esc(N.roomName) + '</h2>' + seatsHTML() + startHTML('開始遊戲') + roomSub());
  }

  /* ---------- 結算計分上榜：揭曉 done 時 net 呼叫 onOver 一次，只有房主/單人送 ---------- */
  function onOverCamel() {
    try {
      if (!NET.boss() || !N.gid || S.lbSentGid === N.gid) return;
      var st = BR.state || {};
      if (st.huTest || st.spectatorTest || st.layoutTest) return; // 測試局不計分
      var f = N.v && N.v.final;
      if (!f || !Array.isArray(f.coins) || !Array.isArray(f.order) || N.who.length < 2) return;
      var MJ = BR.MJ || window.MJ;
      var submit = BR.lbSubmit || (window.MJLeaderboard && window.MJLeaderboard.lbSubmit);
      if (!MJ || !MJ.lbCamelPoints || !submit) return;
      var scored = MJ.lbCamelPoints(f.order.slice(), f.coins.slice());
      if (!scored || !Array.isArray(scored.points) || !Array.isArray(scored.ranks)) return;
      var hits = function (list, i) { return (list || []).filter(function (b) { return b.p === i && b.hit; }).length; };
      var humans = N.who.filter(function (w) { return !w.ai; }).length;
      var type = humans >= 2 ? 'human' : 'solo';
      S.lbSentGid = N.gid;
      submit('camel-' + N.gid, {
        ts: Date.now(), game: 'camel', type: type,
        difficulty: type === 'solo' ? N.level : null,
        players: N.who.map(function (w, i) {
          return { name: w.name, human: !w.ai, avatar: w.avatar,
            money: f.coins[i] || 0, points: scored.points[i], rank: scored.ranks[i],
            champHits: hits(f.champBets, i), loserHits: hits(f.loserBets, i), coins: f.coins[i] || 0 };
        })
      });
    } catch (e) { /* 送出失敗不擋結算畫面 */ }
  }

  /* ---------- NET 變化 ---------- */
  function onNet(why) {
    if (!S.active || !N.mode) return;
    if (why === 'closed') { NET.leave(); clearAnim(); showReady(); return; }
    if (why === 'leave') { leave(); return; }
    if (S.round !== N.round) { S.round = N.round; S.lastSeq = null; S.prevStacks = null; S.sheet = ''; S.sheetMin = false; S.turnKey = ''; }
    checkEvent();
    if (N.phase === 'room') {
      if (S.page !== 'help' && S.page !== 'avatar' && S.page !== 'invite') showRoom();
      return;
    }
    if (N.phase === 'playing' || N.phase === 'over') {
      if (S.page && S.page !== 'menu' && S.page !== 'help' && S.page !== 'invite') hidePanel();
      else draw();
      if (N.phase === 'over' && N.v && N.v.final && !S.anim && S.page !== 'invite' && S.page !== 'help') {
        /* 結算在 #cm-root，面板收起 */
        if (S.panel && S.page !== 'menu') hidePanel();
      }
      return;
    }
    draw();
  }

  /* ---------- 進出與按鈕 ---------- */
  function open() {
    S.active = true; BR.showScreen('camel'); NET.leave(true); ensureAssets();
    clearAnim(); S.lastSeq = null; S.round = null; S.prevStacks = null; S.sheet = ''; S.sheetMin = false; S.turnKey = '';
    BR.ensureAudio(); showReady(); bgmSync();
  }
  function leave() {
    clearAnim(); clearToast(); S.active = false; bgmSync();
    NET.leave(true); voiceHome();
    $('cm-panel').classList.add('hidden'); S.panel = false; S.page = '';
    var root = $('cm-root'); if (root) root.innerHTML = '';
    BR.backToHall();
  }
  function onAvatarChange() { if (S.active && N.mode) NET.updateMe(); }
  function act(type, extra) { S.sheet = ''; S.sheetMin = false; S.tilePos = 0; var ok = NET.act(type, extra); draw(true); return ok; }
  function onAction(b) {
    var a = b.dataset.cm, v = b.dataset.v, room = N.mode === 'host';
    if (a === 'avatar') { BR.openAvatarPicker(); return; }
    if (a === 'music') { BR.toggleMusic(); bgmSync(); if (S.page === 'menu') menu(); return; }
    if (a === 'sfx') { BR.toggleSfx(); if (S.page === 'menu') menu(); return; }
    BR.ensureAudio(); bgmSync();
    if (a !== 'cell') BR.sfx('click');
    if (a === 'ai') { if (room) NET.setRoom({ ai: N.ai + Number(v) }); else { setPref({ ai: pref().ai + Number(v) }); showSetup(); } }
    else if (a === 'level') { if (room) NET.setRoom({ level: v }); else { setPref({ level: v }); showSetup(); } }
    else if (a === 'setup') { NET.leave(true); showSetup(); }
    else if (a === 'solo') { var p = pref(); NET.leave(true); resetRound(); hidePanelQuiet(); NET.solo(p.ai, p.level); }
    else if (a === 'resume') { resetRound(); if (!NET.resume(true)) showReady(); else hidePanelQuiet(); }
    else if (a === 'resume-net') { resetRound(); if (!NET.resume()) showReady(); else hidePanelQuiet(); }
    else if (a === 'rooms') { S.roomSig = ''; showRooms(); }
    else if (a === 'create') { NET.forget(); resetRound(); NET.create(); }
    else if (a === 'join') {
      var r = NET.rooms().filter(function (x) { return x.roomId === b.dataset.room; })[0];
      if (!r) { BR.toast('這個房間剛剛關掉了'); showRooms(); } else { resetRound(); NET.join(r); }
    }
    else if (a === 'net-start') NET.start();
    else if (a === 'invite') showInvite();
    else if (a === 'copy-invite') copyInvite(b);
    else if (a === 'invite-back') { if (N.phase === 'room') showRoom(); else hidePanel(); }
    else if (a === 'close') hidePanel();
    else if (a === 'auto') { hidePanel(); NET.setAuto(!NET.auto()); }
    else if (a === 'auto-off') { NET.setAuto(false); draw(true); }
    else if (a === 'ready') showReady();
    else if (a === 'menu') menu();
    else if (a === 'room') showRoom();
    else if (a === 'help') { var from = S.page; S.page = 'help';
      help(from === 'menu' ? 'menu' : from === 'invite' ? 'invite-back' : N.mode ? 'room' : 'ready'); }
    else if (a === 'zoom-in' || a === 'zoom-out' || a === 'zoom-home') {
      var bd = $('cm-root') && $('cm-root').querySelector('.cm-board');
      if (bd) { var br2 = bd.getBoundingClientRect();
        if (a === 'zoom-home') { S.zoom = { s: 1, x: 0, y: 0 }; zoomApply(bd); }
        else zoomAt(bd, br2.width / 2, br2.height / 2, a === 'zoom-in' ? 1.45 : 1 / 1.45);
        draw(true); }
    }
    else if (a === 'options') { S.sheet = myTurn() ? 'actions' : 'wait'; S.sheetMin = false; draw(true); }
    else if (a === 'sheet-close') { S.sheet = ''; S.sheetMin = false; draw(true); }
    else if (a === 'sheet-min') { if (S.sheet === 'wait') S.sheet = ''; else S.sheetMin = true; draw(true); }
    else if (a === 'sheet-open') { S.sheetMin = false; draw(true); }
    else if (a === 'sheet-actions') { S.sheet = 'actions'; S.sheetMin = false; S.tilePos = 0; draw(true); }
    else if (a === 'bet-open') { S.sheet = 'bet'; S.sheetMin = false; draw(true); }
    else if (a === 'tile-open') { S.sheet = 'tile'; S.sheetMin = false; S.tilePos = 0; S.tileDir = 0; draw(true); }
    else if (a === 'guess-open') { S.sheet = 'guess'; S.sheetMin = false; draw(true); }
    else if (a === 'guess-kind') { S.guessKind = v; draw(true); }
    else if (a === 'bet') { if (myTurn()) act('bet', { camel: b.dataset.camel }); }
    else if (a === 'roll') { if (myTurn()) act('roll'); }
    else if (a === 'guess-camel') {
      if (myTurn() && !guessedCamel(S.guessKind, b.dataset.camel)) {
        if (act('guess', { kind: S.guessKind, camel: b.dataset.camel })) saveGuess(S.guessKind, b.dataset.camel);
      }
    }
    else if (a === 'tile-dir') {
      S.tileDir = Number(v);
      if (S.tilePos && myTurn()) act('tile', { pos: S.tilePos, dir: S.tileDir });
      else draw(true);
    }
    else if (a === 'cell') {
      var pos = Number(b.dataset.pos);
      if (!myTurn() || !legalTile(N.v, pos)) return;
      BR.sfx('click');
      if (S.tileDir) act('tile', { pos: pos, dir: S.tileDir });
      else { S.tilePos = pos; draw(true); }
    }
    else if (a === 'chat') {
      if (S.panel) hidePanel(); /* 從右上角選單開聊天：先收選單，聊天室不被面板擋 */
      /* 大廳共用聊天：bridge 有 openHallChat（app.js），沒有就用 window.__openChat */
      if (BR.openHallChat) BR.openHallChat();
      else if (window.__openChat) window.__openChat();
      else BR.toast('聊天室還沒準備好');
    }
    else if (a === 'leg-ack' || a === 'leg-next') NET.act('leg-ack');
    else if (a === 'reveal') { if (NET.boss()) NET.act('reveal', { mode: v }); }
    else if (a === 'flip') { if (NET.boss()) NET.act('flip'); }
    else if (a === 'again') {
      if (N.mode === 'solo') { resetRound(); NET.solo(N.ai || pref().ai, N.level || pref().level); }
      else if (NET.boss()) NET.start();
    }
    else if (a === 'stop' || a === 'hall') {
      if (N.mode && N.mode !== 'solo' && N.phase === 'playing' && (N.me >= 0 || room) && !b.dataset.sure) {
        b.dataset.sure = '1';
        b.textContent = a === 'stop' ? '不算輸贏，再按一次'
          : room ? (BR.hasOthers(N) ? '會換別人當房主，再按一次' : '房間會關掉，再按一次') : '確定離開？再按一次';
        return;
      }
      if (a === 'stop') { S.page = ''; NET.stop(); } else leave();
    }
  }
  function resetRound() { clearAnim(); clearToast(); S.lastSeq = null; S.round = null; S.prevStacks = null; S.sheet = ''; S.sheetMin = false; S.turnKey = ''; }
  function hidePanelQuiet() {
    voiceHome(); $('cm-panel').classList.add('hidden'); S.panel = false; S.page = '';
  }
  function bind() {
    var enter = $('btn-enter-camel');
    if (enter) enter.addEventListener('click', function () { BR.ensureAudio(); BR.sfx('click'); open(); });
    var panel = $('cm-panel'), root = $('cm-root');
    if (panel) panel.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('[data-cm]'); if (b) onAction(b);
    });
    if (root) root.addEventListener('click', function (e) {
      bgmSync(); /* 自動播放被擋時，第一次點按再試 */
      var b = e.target.closest && e.target.closest('[data-cm]');
      if (b && b.classList.contains('cm-fab') && Date.now() - S.fabSuppressClick < 500) return; /* 剛拖曳完不誤觸開卡 */
      if (b && b.dataset.cm === 'cell' && Date.now() - S.zoomSuppressClick < 500) return; /* 剛平移/縮放完不誤觸放板 */
      if (b) onAction(b);
    });
    /* 浮動行動鈕拖曳：按住拖到地圖任意位置（觸控＋滑鼠，pointer 統一處理）；
       位移超過 8px 才算拖曳，短按照常打開行動卡；位置夾在地圖內並記住 */
    if (root) {
      root.addEventListener('pointerdown', function (e) {
        var fab = e.target.closest && e.target.closest('.cm-fab'); if (!fab) return;
        var board = root.querySelector('.cm-board'); if (!board) return;
        var fr = fab.getBoundingClientRect();
        S.fabDrag = { id: e.pointerId, sx: e.clientX, sy: e.clientY,
          fx: fr.left, fy: fr.top, fw: fr.width, fh: fr.height, moved: false };
        try { fab.setPointerCapture(e.pointerId); } catch (err) {}
      });
      root.addEventListener('pointermove', function (e) {
        var d = S.fabDrag; if (!d || e.pointerId !== d.id) return;
        var dx = e.clientX - d.sx, dy = e.clientY - d.sy;
        if (!d.moved && Math.hypot(dx, dy) < 8) return; /* 門檻內算短按，不動 */
        d.moved = true;
        var fab = root.querySelector('.cm-fab'), board = root.querySelector('.cm-board');
        if (!fab || !board) return;
        fab.classList.add('cm-dragging');
        var br = board.getBoundingClientRect(), app = fab.offsetParent;
        var ar = app ? app.getBoundingClientRect() : { left: 0, top: 0 };
        var left = Math.max(br.left + FAB_MARGIN,
          Math.min(br.right - FAB_MARGIN - d.fw, d.fx + dx));
        var top = Math.max(br.top + FAB_MARGIN,
          Math.min(br.bottom - FAB_MARGIN - d.fh, d.fy + dy));
        fab.style.left = (left - ar.left) + 'px'; fab.style.top = (top - ar.top) + 'px';
        fab.style.right = 'auto'; fab.style.bottom = 'auto';
        var rangeX = Math.max(1, br.width - d.fw - FAB_MARGIN * 2);
        var rangeY = Math.max(1, br.height - d.fh - FAB_MARGIN * 2);
        d.px = (left - br.left - FAB_MARGIN) / rangeX;
        d.py = (top - br.top - FAB_MARGIN) / rangeY;
        if (e.cancelable) e.preventDefault();
      });
      var fabEnd = function (e) {
        var d = S.fabDrag; if (!d || e.pointerId !== d.id) return;
        S.fabDrag = null;
        var fab = root.querySelector('.cm-fab');
        if (fab) fab.classList.remove('cm-dragging');
        if (d.moved) {
          saveFabPos(d.px == null ? fabPos().x : d.px, d.py == null ? fabPos().y : d.py);
          S.fabSuppressClick = Date.now(); /* 放開的 click 不開卡 */
          draw(true); /* 補畫拖曳期間被擋的重繪，並依記住位置定位；短按不重繪，click 照常開卡 */
        }
      };
      root.addEventListener('pointerup', fabEnd);
      root.addEventListener('pointercancel', fabEnd);
      /* 地圖手勢：雙指捏合縮放、放大時單指拖曳平移、雙點回全圖（或放大）。
         浮動鈕與縮放鈕不進手勢；放板點格短按照常，拖曳/捏合後抑制 click 不誤觸。 */
      var gestureBoard = function (e) {
        if (e.target.closest && (e.target.closest('.cm-fab') || e.target.closest('.cm-zoomctl')
          || e.target.closest('.cm-act-toast') || e.target.closest('.cm-roll-wrap') || e.target.closest('.cm-sprint'))) return null;
        return e.target.closest && e.target.closest('.cm-board');
      };
      root.addEventListener('pointerdown', function (e) {
        var board = gestureBoard(e); if (!board) return;
        S.zp[e.pointerId] = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false };
        var ids = Object.keys(S.zp);
        if (ids.length === 2) {
          var a = S.zp[ids[0]], b2 = S.zp[ids[1]], r = board.getBoundingClientRect();
          S.pinch = { d: Math.hypot(a.x - b2.x, a.y - b2.y) || 1,
            cx: (a.x + b2.x) / 2 - r.left, cy: (a.y + b2.y) / 2 - r.top };
          S.zoomSuppressClick = Date.now();
        }
        try { board.setPointerCapture(e.pointerId); } catch (err) {}
      });
      root.addEventListener('pointermove', function (e) {
        var p = S.zp[e.pointerId]; if (!p) return;
        var board = root.querySelector('.cm-board'); if (!board) return;
        var dx = e.clientX - p.x, dy = e.clientY - p.y;
        p.x = e.clientX; p.y = e.clientY;
        if (Math.hypot(e.clientX - p.sx, e.clientY - p.sy) > 6) p.moved = true;
        var ids = Object.keys(S.zp);
        if (ids.length === 2 && S.pinch) {
          var a = S.zp[ids[0]], b2 = S.zp[ids[1]], r = board.getBoundingClientRect();
          var d = Math.hypot(a.x - b2.x, a.y - b2.y) || 1;
          var cx = (a.x + b2.x) / 2 - r.left, cy = (a.y + b2.y) / 2 - r.top;
          var ns = Math.max(1, Math.min(3.5, S.zoom.s * d / S.pinch.d));
          S.zoom.x = cx - (S.pinch.cx - S.zoom.x) * ns / S.zoom.s;
          S.zoom.y = cy - (S.pinch.cy - S.zoom.y) * ns / S.zoom.s;
          S.zoom.s = ns; S.pinch = { d: d, cx: cx, cy: cy };
          zoomApply(board); S.zoomSuppressClick = Date.now();
          if (e.cancelable) e.preventDefault();
        } else if (ids.length === 1 && S.zoom.s > 1 && p.moved) {
          S.zoom.x += dx; S.zoom.y += dy; zoomApply(board);
          S.zoomSuppressClick = Date.now();
          if (e.cancelable) e.preventDefault();
        }
      });
      var gestureEnd = function (e) {
        var p = S.zp[e.pointerId]; if (!p) return;
        delete S.zp[e.pointerId];
        if (Object.keys(S.zp).length < 2) S.pinch = null;
        var board = root.querySelector('.cm-board');
        if (!p.moved && board) { /* 雙點：放大狀態回全圖、未放大放大到 2 倍（放板亮格不觸發，點格優先） */
          var now = Date.now(), r = board.getBoundingClientRect();
          if (S.lastTap && now - S.lastTap.t < 350
            && Math.hypot(e.clientX - S.lastTap.x, e.clientY - S.lastTap.y) < 40
            && !(e.target.closest && e.target.closest('[data-cm="cell"]'))) {
            if (S.zoom.s > 1.01) { S.zoom = { s: 1, x: 0, y: 0 }; zoomApply(board); }
            else zoomAt(board, e.clientX - r.left, e.clientY - r.top, 2);
            S.zoomSuppressClick = now; S.lastTap = null; draw(true);
          } else S.lastTap = { t: now, x: e.clientX, y: e.clientY };
        }
        if (p.moved) { S.zoomSuppressClick = Date.now(); draw(true); }
      };
      root.addEventListener('pointerup', gestureEnd);
      root.addEventListener('pointercancel', gestureEnd);
      window.addEventListener('resize', function () { if (S.active && !S.fabDrag) placeFab(); });
    }
    setInterval(function () { if (S.active) tickText(); }, 500);
    setInterval(function () { if (!N.mode) onRooms(); }, 2000);
    N.onChange = onNet; N.onRooms = onRooms; N.onOver = onOverCamel;
  }
  bind();
  window.Camel = {
    open: open,
    joinRoom: function (id) { open(); onAction({ dataset: { cm: 'join', room: id } }); },
    back: function (same) { open(); onAction({ dataset: { cm: same ? 'resume-net' : 'create' } }); },
    onAvatarChange: onAvatarChange,
    debug: function () { return S; }
  };
})();
