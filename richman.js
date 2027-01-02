/* 地產大亨 richman.js — 畫面：直向長方形地圖滿屏（一屏看完整圈、縮放拖拉輔助）、棋子逐格跳、買地蓋房、13 張卡（全公開）、神明、結算揭曉。
   規則在 richman-engine.js，房間在 richman-net.js；素材延遲載入 richman-assets.js（window.RichmanAssets）。
   全部畫面渲染進 #rm-root，面板用 #rm-panel（照 camel.js 的 showPanel 模式搬 voice-bar）。 */
(function () {
  'use strict';
  var E = window.RichmanEngine, NET = window.RichmanNet, BR = window.__richmanBridge;
  if (!E || !NET || !BR) return;
  var N = NET.state, PREF = 'catmj-richman-pref';
  var LV = { 1: '簡單', 2: '普通', 3: '厲害' };
  var BODIES = { suit: '西裝', hoodie: '帽T', dress: '洋裝', sport: '運動服' };
  var COLORS = E.PLAYER_COLORS.map(function (c) { return c.hex; }); // 代表色（進遊戲前自選，撞色自動錯開）
  function pColor(v, i) { return E.colorOf(v && v.players[i], i); } // {id,name,hex,light}
  var DISTRICT_COLORS = ['#ff9800', '#00acc1', '#e91e63', '#7cb342', '#fb8c00', '#00897b', '#5e35b1', '#3949ab', '#c0ca33', '#6d4c41']; // 區色（格子底部小條，跟地主邊框分開看）
  function districtColor(t) { return DISTRICT_COLORS[((t.district % DISTRICT_COLORS.length) + DISTRICT_COLORS.length) % DISTRICT_COLORS.length]; }
  var BUILD_IMG = ['', 'b_house', 'b_shop', 'b_office', 'b_hotel']; // 一級小屋、二級店面，大小遞增
  var BUILD_NAME = ['空地', '透天厝', '小店', '大樓', '旅館'];
  var CARD_DESC = {
    dice: '自己選步數代替擲骰（1顆1～6步、2顆2～12步）', roadblock: '在任一格放路障，任何人走到就停下（包含自己）',
    turtle: '指定一人（可含自己）連續 3 回合每回合只能走 1 步', stay: '行動前用：原地停留一回合結束、不擲骰、不觸發腳下格',
    demolish: '拆別人一塊地的一級房子', deed: '買下你站著的這塊別人的地，有房子連房子一起買（地價＋建築價值）',
    seal: '查封別人一塊地 3 回合，不收租', free: '付過路費時跳出問要不要免付一次',
    equalize: '全場現金平均分配', steal: '隨機搶別人一張卡',
    pardon: '立刻出監獄／出院', sendgod: '送走窮神衰神，或請一位好神來',
    trap: '陷害指定一人進監獄', missile: '飛彈打任一格：格上的人送醫院 1 回合、建築夷為平地'
  };
  var CHANCE_TEXT = {
    invoice: '發票中獎！領 $2,000', nightmarket: '夜市抽獎中了！領 $1,500', easycard: '悠遊卡退費 $800',
    stock: '股票小賺 $1,200', fortuneGod: '福神來附身！', freeCard: '得到一張免費卡',
    dinner: '朋友請客，省下 $500', go101: '直達信義101！', rollAgain: '再擲一次骰子！',
    freeBuild: '免費蓋一級房子！', taxRefund: '退稅 $1,000', birthday: '生日快樂！每人送你 $300'
  };
  var FATE_TEXT = {
    fine: '違規停車，罰 $800', taxEvasion: '補稅 $1,500', cold: '重感冒，住院一回合',
    crash: '車禍！住院一回合', wallet: '錢包掉了，損失 $1,000', leak: '水管漏水，修理 $700',
    police: '被警察抓到，進監獄！', poorGod: '窮神來附身了…', back3: '走錯路，後退 3 格',
    loseCard: '弄丟一張卡', drinks: '請全場喝飲料，每人 $200', quake: '地震！一棟房子倒一級'
  };
  var S = { active: false, page: '', panel: false, sheet: '', cardSel: '', lastSeq: null, round: null,
    anim: null, police: null, ambulance: null, opening: null, openingRound: null, animTimers: [], animQueue: [], diceShown: null, evCard: null, cardFx: null, cardFxTimers: [], toast: null, toastTimer: null, roomSig: '', bgm: null, sfxCache: {},
    map: { scale: 0, tx: 0, ty: 0, mode: 'fixed', followSeat: -1 }, drag: null, fabPos: null, fabDrag: null, suppressClick: 0, revealStep: 0, lbType: '', tileInfo: -1, pick: null, deedTile: -1, playerInfo: -1, saveConfirm: null, shopConfirm: null }; // pick={card,kind:'tile'|'player'} 地圖選目標模式；saveConfirm={action:'save'|'load'|'delete',slot}
  var FOLLOW_ZOOM = 2; // 跟隨目標：比全圖（1 倍）拉近約一倍
  function $(id) { return document.getElementById(id); }
  /* 房間設定依人數分開記：2/3/4 人各存上一次（回合/骰子/起始現金/物價/神明/銀行/代表色/難度/秒數），
     切人數自動帶入該人數上次設定、互不覆蓋；衣服全人數共用。舊版單份設定搬進它原本的人數。 */
  function normPc(v) { return Math.max(2, Math.min(4, Math.floor(v) || 4)); }
  function rawPref() {
    var p; try { p = JSON.parse(localStorage.getItem(PREF)); } catch (e) {} p = p && typeof p === 'object' ? p : {};
    if (!p.byCount || typeof p.byCount !== 'object') { // 舊版單份：只搬進原本的人數，其他人數用預設
      var pc0 = normPc(p.playerCount), by = {}; by[pc0] = p;
      p = { playerCount: pc0, body: p.body, byCount: by };
    }
    return p;
  }
  function pref(pc) {
    var raw = rawPref();
    pc = normPc(pc === undefined ? raw.playerCount : pc);
    var p = raw.byCount[pc] && typeof raw.byCount[pc] === 'object' ? raw.byCount[pc] : {};
    var custom = !!p.startCashCustom, diceCustom = !!p.diceCustom, roundsCustom = !!p.roundsCustom;
    return { playerCount: pc,
      roundsCustom: roundsCustom,
      rounds: roundsCustom ? E.normRounds(p.rounds, pc) : E.defaultRounds(pc),
      turnSecs: [0, 30, 60].indexOf(Number(p.turnSecs)) >= 0 ? Number(p.turnSecs) : 60,
      level: LV[p.level] ? Number(p.level) : 2, body: BODIES[raw.body] ? raw.body : 'suit',
      startCashCustom: custom,
      startCash: custom ? E.normStartCash(p.startCash, pc) : E.defaultStartCash(pc),
      diceCustom: diceCustom,
      diceCount: diceCustom ? E.normDiceCount(p.diceCount, pc) : E.defaultDiceCount(pc),
      priceMult: E.normPriceMult(p.priceMult), godsEnabled: E.normGodsEnabled(p.godsEnabled),
      bankEnabled: E.normBankEnabled(p.bankEnabled, pc), shopEnabled: E.normShopEnabled(p.shopEnabled), aiShopEnabled: E.normAiShopEnabled(p.aiShopEnabled), startCardsEnabled: !!p.startCardsEnabled, startCards: E.normStartCards(p.startCards) || [], color: E.normColor(p.color) || 'red' };
  }
  function setPref(o, pc) {
    try {
      var raw = rawPref();
      if (o.body !== undefined) raw.body = o.body;
      if (o.playerCount !== undefined) raw.playerCount = normPc(o.playerCount); // 切人數只記上次選的人數，不覆蓋該人數設定
      var target = normPc(pc === undefined ? raw.playerCount : pc);
      var cur = pref(target); delete cur.body;
      Object.keys(o).forEach(function (k) { if (k !== 'body' && k !== 'playerCount') cur[k] = o[k]; });
      cur.playerCount = target;
      raw.byCount[target] = cur;
      localStorage.setItem(PREF, JSON.stringify(raw));
    } catch (e) {}
  }
  var BLANK = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
  function asset(k) {
    var A = window.RichmanAssets; if (!A) return BLANK;
    return A[k] || A[k.replace(/_/g, '-')] || BLANK;
  }
  function hasAsset(k) { var A = window.RichmanAssets; return !!(A && (A[k] || A[k.replace(/_/g, '-')])); }
  var assetsLoading = false;
  function ensureAssets() {
    if (window.RichmanAssets || assetsLoading) return;
    assetsLoading = true;
    var sc = document.createElement('script');
    sc.src = 'richman-assets.js?v=83b54527';
    sc.onload = function () { if (S.active) { draw(true); bgmSync(); } };
    sc.onerror = function () { assetsLoading = false; };
    document.head.appendChild(sc);
  }
  function totalOf(p) { return p.cash + p.assets + (p.deposit || 0) - (p.loan || 0); }
  function money(n) { return '$' + Number(n || 0).toLocaleString('en-US'); }
  function cardImg(c) { var k = c === 'missile' ? 'fx_missile' : 'card_' + c; return hasAsset(k) ? '<img src="' + asset(k) + '" alt="">' : '<span class="rm-card-emoji">' + (CARD_FX_ICON[c] || '🃏') + '</span>'; }
  function shortMoney(n) { n = Number(n || 0); return n >= 10000 ? '$' + (Math.round(n / 1000) / 10) + '萬' : money(n); }
  function roundsText(rounds) { return rounds === 0 ? '不限回合' : rounds + ' 回合'; }
  function shopText(on) { return on === false ? '無商店' : '有商店'; }
  function aiShopText(on) { return on === false ? '電腦不進商店' : '電腦照難度進商店'; }
  function startCardsText(enabled, list) { if (!enabled) return '開局隨機1張卡'; var l = E.normStartCards(list) || []; if (!l.length) return '開局自選：不發卡'; var counts = {}; l.forEach(function (c) { counts[c] = (counts[c] || 0) + 1; }); return '開局自選：' + Object.keys(counts).map(function (c) { return E.CARD_NAMES[c] + '×' + counts[c]; }).join('、'); }
  function bankText(on, pc) { return pc === 2 ? '無銀行' : on ? '有銀行' : '無銀行'; }
  function godsText(list) { var g = E.normGodsEnabled(list); return !g.length ? '神明：不出現' : g.length === E.GODS.length ? '神明：五位全開' : '神明：' + g.map(function (t) { return E.GOD_NAMES[t]; }).join('、'); }
  function priceText(m) { return '物價 ' + E.normPriceMult(m) + ' 倍起'; }
  function roundProgress(v) { return (v.rounds === 0 ? '第 ' + v.round + ' 回合・不限回合' : '第 ' + Math.min(v.round, v.rounds) + '／' + v.rounds + ' 回合') + '・物價指數 ' + (E.priceIndexPct ? E.priceIndexPct(v) : 100); }
  function pname(i) { return i === N.me ? '我' : BR.esc((N.who[i] || {}).name || ''); }
  function pnameFull(i) { var w = N.who[i] || {}; return BR.esc(w.name || '') + (i === N.me ? '（你）' : ''); }
  function myTurn() {
    return N.phase === 'playing' && N.v && N.v.phase !== 'over' && N.v.turn === N.me && N.me >= 0 && !NET.auto() && !S.anim && !S.police && !S.ambulance && !S.opening && !S.diceShown && !S.evCard && !S.cardFx && !S.animQueue.length &&
      !(N.v.players[N.me] && N.v.players[N.me].bankrupt);
  }
  function isSpec() { return N.me < 0 || (N.v && N.v.players[N.me] && N.v.players[N.me].bankrupt); }

  /* ---------- 音樂／音效 ---------- */
  function bgmSync() {
    if (!S.bgm && hasAsset('bgm')) { try { S.bgm = new Audio(asset('bgm')); S.bgm.loop = true; S.bgm.volume = 0.32; } catch (e) {} }
    if (!S.bgm) return;
    if (S.active && BR.state.musicOn) { var p = S.bgm.play(); if (p && p.catch) p.catch(function () {}); }
    else if (!S.bgm.paused) S.bgm.pause();
  }
  function sfx(name) {
    if (!BR.state.sfxOn || !hasAsset('sfx_' + name)) return;
    try {
      if (!S.sfxCache[name]) S.sfxCache[name] = new Audio(asset('sfx_' + name));
      var a = S.sfxCache[name]; a.currentTime = 0; var p = a.play(); if (p && p.catch) p.catch(function () {});
    } catch (e) {}
  }

  /* ---------- 排行榜（房主存一次；雲端同 leaderboard.js，另放 /leaderboard/richman/games） ---------- */
  var LBQ = 'catmj-richman-queue', LBC = 'catmj-richman-games';
  function lbRead(k) { try { var v = JSON.parse(localStorage.getItem(k)); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch (e) { return {}; } }
  function lbWrite(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  var lbGames = lbRead(LBC), lbQueue = lbRead(LBQ), lbSending = null, lbState = '';
  function lbCloud(path, body) {
    var LB = window.MJLeaderboard;
    if (!LB) return Promise.reject(new Error('no lb'));
    return LB.lbFetchJSON(LB.LB_URL + '/leaderboard/richman/' + path + '.json',
      body ? { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  }
  function lbSave(rec) {
    if (!rec) return;
    lbQueue[Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8)] = rec;
    lbWrite(LBQ, lbQueue); lbFlush();
  }
  function lbFlush() {
    if (lbSending) return lbSending;
    var chain = Promise.resolve();
    Object.keys(lbQueue).forEach(function (id) {
      chain = chain.then(function () { return lbCloud('games/' + id, lbQueue[id]); })
        .then(function () { lbGames[id] = lbQueue[id]; delete lbQueue[id]; lbWrite(LBQ, lbQueue); lbWrite(LBC, lbGames); });
    });
    lbSending = chain.then(function () { lbSending = null; return true; }, function () { lbSending = null; return false; });
    return lbSending;
  }
  function lbRefresh(then) {
    lbState = 'wait';
    return lbFlush().then(function () { return lbCloud('games'); })
      .then(function (d) { lbGames = d && typeof d === 'object' ? d : {}; lbWrite(LBC, lbGames); lbState = ''; },
        function () { lbState = 'off'; })
      .then(function () { if (then) then(); });
  }
  /* 大廳排行榜（leaderboard.js）共用：type ''/'all'=全部、'human'=跟家人玩、'solo'=自己跟電腦 */
  function lbListHTML(myName, type) {
    var all = Object.assign({}, lbGames, lbQueue);
    var rows = E.standings(Object.keys(all).map(function (k) { return E.normRecord(all[k]); }).filter(Boolean),
      type === 'human' || type === 'solo' ? type : undefined);
    if (!rows.length) return '<div class="lb-empty">' + (lbState === 'wait' ? '下載中…' : lbState === 'off' ? '現在連不上，等一下再看' : '還沒有紀錄<br>玩完一局就會記在這裡') + '</div>';
    return rows.map(function (r) {
      var me = r.name === myName;
      return '<div class="lb-row' + (me ? ' me' : '') + '"><span class="lb-rank">' + r.rank + '</span>'
        + '<span class="lb-avatar">' + BR.avatarSVG(me ? BR.state.avatarId : r.avatar, 52, r.name) + '</span>'
        + '<span class="lb-mid"><span class="lb-nameline"><span class="lb-name">' + BR.esc(r.name) + '</span>'
        + (me ? '<span class="lb-you">你</span>' : '') + '</span>'
        + '<span class="lb-wl">玩 ' + r.games + ' 局・平均第 ' + r.avgRank.toFixed(1) + ' 名</span></span>'
        + '<span class="lb-pts"><b>' + r.wins + '</b><span>勝</span></span></div>';
    }).join('');
  }
  function lbHTML() {
    var tabs = [['', '全部'], ['human', '跟家人'], ['solo', '自己玩']].map(function (t) {
      return '<button data-rm="lb-type" data-v="' + t[0] + '" aria-pressed="' + (S.lbType === t[0]) + '">' + t[1] + '</button>';
    }).join('');
    return '<h2>🏆 地產大亨排行榜</h2><div class="st-choices rm-c3">' + tabs + '</div>' + lbListHTML(BR.state.nickname, S.lbType)
      + '<div class="st-sub"><button data-rm="close">關閉</button></div>';
  }
  function showBoard() { S.page = 'board'; showPanel(lbHTML()); lbRefresh(function () { if (S.page === 'board') showPanel(lbHTML()); }); }

  /* 直向長方形路線：格子排四邊配合手機螢幕，一屏看完整圈不用拖拉。
     16格=4欄×6列、24格=5×9、32格=6×12（周長格數剛好）；起點左下、沿底邊→右邊→頂邊→左邊繞一圈。
     座標是地圖框的比例（地圖框本身就是直向長方形滿屏），縮放拖拉只是輔助看大。 */
  var MAP_GRID = { 16: [4, 6], 24: [5, 9], 32: [6, 12] };
  function tileCoords(v) {
    var n = v.tiles.length, grid = MAP_GRID[n] || [Math.ceil(Math.sqrt(n)), Math.ceil(n / Math.ceil(Math.sqrt(n)))];
    var cols = grid[0], rows = grid[1], cells = [], r, c;
    for (c = 0; c < cols; c++) cells.push([c, rows - 1]);              // 底邊左→右（起點左下）
    for (r = rows - 2; r >= 0; r--) cells.push([cols - 1, r]);         // 右邊下→上
    for (c = cols - 2; c >= 0; c--) cells.push([c, 0]);                // 頂邊右→左
    for (r = 1; r <= rows - 2; r++) cells.push([0, r]);                // 左邊上→下
    return cells.slice(0, n).map(function (cell) {
      return { x: (cell[0] + 0.5) / cols, y: (cell[1] + 0.5) / rows, w: 0.94 / cols, h: 0.94 / rows, col: cell[0], row: cell[1], cols: cols, rows: rows };
    });
  }
  function pawnInner(v, i) {
    var p = v.players[i], w = N.who[i] || {};
    var photo = /^ph-/.test(p.avatar || '');
    var head = '<span class="rm-pawn-head' + (photo ? ' rm-photo' : '') + '">' + BR.avatarSVG(p.avatar, 30, p.name) + '</span>';
    var body = hasAsset('body_' + (w.body || 'suit')) ? '<img class="rm-pawn-body" src="' + asset('body_' + (w.body || 'suit')) + '" alt="">' : '';
    var god = p.god ? '<span class="rm-pawn-god"><img src="' + asset('god_' + p.god.type) + '" alt="">'
      + '<b>' + E.GOD_NAMES[p.god.type] + ' ' + p.god.left + '</b></span>' : '';
    return god + '<span class="rm-pawn-flip">' + head + body + '</span>'
      + '<span class="rm-pawn-name" style="background:' + pColor(v,i).hex + '">' + BR.esc(p.name) + '</span>';
  }
  function pawnHTML(v, i, posIdx, sameCount) {
    var p = v.players[i];
    if (p.bankrupt) return '';
    var off = sameCount > 1 ? [[-9, -4], [9, -4], [-9, 8], [9, 8]][posIdx] || [0, 0] : [0, 0];
    var captured = (S.police && S.police.seat === i && S.police.phase === 'grab') || (S.ambulance && S.ambulance.phase === 'grab' && S.ambulance.seats.indexOf(i) >= 0);
    return '<div class="rm-pawn' + (v.turn === i && v.phase !== 'over' ? ' rm-pawn-turn' : '') + (captured ? ' rm-pawn-captured' : '') + (S.pick && S.pick.kind === 'player' && validPlayers(S.pick.card).indexOf(i) >= 0 ? ' rm-pawn-pick' : '') + '" data-seat="' + i + '"'
      + ' style="transform:translate(calc(-50% + ' + off[0] + 'px),calc(-92% + ' + off[1] + 'px))">'
      + pawnInner(v, i) + '</div>';
  }
  /* 移動中的棋子：浮層定位在地圖座標，CSS transition 逐格滑過去（不瞬移） */
  function movingPawnHTML(v) {
    if (!S.anim) return '';
    var i = S.anim.seat;
    return '<div class="rm-pawn rm-pawn-moving' + (S.anim.flip ? ' rm-flip' : '') + '" id="rm-moving-pawn" data-seat="' + i + '"'
      + ' style="left:' + (S.anim.x * 100) + '%;top:' + (S.anim.y * 100) + '%">'
      + pawnInner(v, i) + '</div>';
  }
  /* 開局亂跑（全人數）：全員順/逆時針亂跑格，減速停在隨機站位，公告後第一回合；點畫面跳過 */
  function openingHTML(v) {
    if (!S.opening) return '';
    var coords = tileCoords(v);
    return '<div class="rm-opening" data-rm="opening-skip" role="button" aria-label="跳過開局動畫">'
      + '<b class="rm-opening-title">🎲 開局站位…點畫面跳過</b>'
      + S.opening.pawns.map(function (pw, i) {
          var c = coords[pw.at] || coords[0];
          return '<div class="rm-pawn rm-open-pawn' + (pw.dir < 0 ? ' rm-flip' : '') + '" id="rm-open-pawn-' + i + '" data-seat="' + i + '"'
            + ' style="left:' + (c.x * 100) + '%;top:' + (c.y * 100) + '%">' + pawnInner(v, i) + '</div>';
        }).join('') + '</div>';
  }
  function maybeOpening() {
    var v = N.v;
    if (!v || N.phase !== 'playing' || v.ply > 0 || !v.startPositions) return;
    if (S.opening || S.openingRound === N.round) return;
    S.openingRound = N.round;
    var n = v.tiles.length, D = 2600;
    var pawns = v.players.map(function (p, i) {
      var dir = (v.startPositions[i] + i) % 2 ? -1 : 1; // 方向由站位決定，全桌一致
      var final = v.startPositions[i];
      var delta = dir > 0 ? (final % n) : ((n - final) % n);
      return { dir: dir, final: final, steps: n * 2 + delta, at: 0 };
    });
    S.opening = { pawns: pawns, timers: [] };
    pawns.forEach(function (pw, i) {
      for (var k = 1; k <= pw.steps; k++) {
        (function (k) {
          var u = k / pw.steps, t = D * (0.5 * u + 0.5 * Math.pow(u, 2.4)); // 先快後慢停定
          S.opening.timers.push(setTimeout(function () {
            if (!S.opening) return;
            pw.at = ((pw.dir * k) % n + n) % n;
            var el = $('rm-open-pawn-' + i), coords = tileCoords(N.v), c = coords[pw.at];
            if (el && c) { el.style.left = (c.x * 100) + '%'; el.style.top = (c.y * 100) + '%'; }
            if (k % 4 === 0) sfx('step');
          }, t));
        })(k);
      }
    });
    S.opening.timers.push(setTimeout(finishOpening, D + 250));
  }
  function finishOpening() {
    if (!S.opening) return;
    S.opening.timers.forEach(clearTimeout); S.opening = null;
    var v = N.v; if (!v) { draw(true); return; }
    S.evCard = { kind: 'start', icon: '🎲', title: '開局站位',
      text: v.players.map(function (p, i) { return p.name + '停在「' + v.tiles[v.startPositions[i]].name + '」'; }).join('、'),
      sub: pname(v.turn) + '先開始', ms: 1900, ev: { type: 'start' } };
    draw(true);
    later(function () { if (S.evCard && S.evCard.kind === 'start') { S.evCard = null; draw(true); } }, 1900);
  }
  /* 警車：程式畫的側面車（車頭朝左），警燈閃爍、輪子轉；抓到人後後座看得到犯人頭像 */
  function policeHTML(v) {
    var pc = S.police; if (!pc || pc.phase === 'wait') return '';
    var p = v.players[pc.seat];
    var prisoner = pc.phase === 'leave'
      ? '<span class="rm-police-prisoner">' + BR.avatarSVG(p.avatar, 26, p.name) + '</span>' : '';
    var wheel = function (cx) {
      return '<g class="rm-wheel"><circle cx="' + cx + '" cy="62" r="13" fill="#20242a"/>'
        + '<circle cx="' + cx + '" cy="62" r="6" fill="#cfd8dc"/>'
        + '<path d="M' + (cx - 11) + ' 62 H' + (cx + 11) + ' M' + cx + ' 51 V73" stroke="#78909c" stroke-width="3"/></g>';
    };
    return '<div class="rm-police rm-police-' + pc.phase + '" id="rm-police-car" data-seat="' + pc.seat + '"'
      + ' style="left:' + pc.x + 'px;top:' + pc.y + 'px" aria-hidden="true">'
      + '<svg viewBox="0 0 160 78" width="148" height="72">'
      + '<ellipse cx="80" cy="74" rx="72" ry="4" fill="rgba(0,0,0,.28)"/>'
      + '<path d="M34 40 L50 17 Q53 12 61 12 L104 12 Q113 12 119 20 L130 40 Z" fill="#f7fafc" stroke="#263238" stroke-width="3"/>'
      + '<path d="M54 36 L64 18 L80 18 L80 36 Z" fill="#9fd4e8" stroke="#263238" stroke-width="2.5"/>'
      + '<path d="M85 18 L103 18 Q109 18 113 24 L121 36 L85 36 Z" fill="#9fd4e8" stroke="#263238" stroke-width="2.5"/>'
      + '<rect x="6" y="38" width="148" height="25" rx="11" fill="#f7fafc" stroke="#263238" stroke-width="3"/>'
      + '<rect x="8" y="50" width="144" height="8" fill="#1565c0"/>'
      + '<rect x="6" y="43" width="10" height="7" rx="3" fill="#ffe082" stroke="#263238" stroke-width="2"/>'
      + '<text x="82" y="48" text-anchor="middle" font-size="16" font-weight="900" fill="#0d2c54">警察</text>'
      + '<g class="rm-siren"><rect x="63" y="3" width="17" height="9" rx="4" fill="#e53935"/>'
      + '<rect x="80" y="3" width="17" height="9" rx="4" fill="#1e88e5"/></g>'
      + wheel(40) + wheel(120)
      + '</svg>' + prisoner + '</div>';
  }
  /* 救護車：生圖的廂型救護車（白車身＋紅十字＋紅條紋，車頭朝左），跟警車轎車一眼分得出來；
     右邊開進來停在傷者身上 → 載上車 → 往左開走送醫院（醫院無專屬格，住院棋子站在地圖中央醫院位置，出院回原格） */
  function ambulanceHTML(v) {
    var am = S.ambulance; if (!am || am.phase === 'wait') return '';
    var patients = am.phase === 'leave' ? am.seats.map(function (seat, k) {
      return '<span class="rm-ambulance-patient" style="left:' + (66 + k * 26) + 'px">' + BR.avatarSVG(v.players[seat].avatar, 24, v.players[seat].name) + '</span>';
    }).join('') : '';
    var body = hasAsset('fx_ambulance')
      ? '<img class="rm-ambulance-img" src="' + asset('fx_ambulance') + '" alt="救護車">'
      : '<span class="rm-ambulance-fallback">🚑 救護車</span>';
    return '<div class="rm-police rm-ambulance rm-police-' + am.phase + '" id="rm-ambulance-car" data-seats="' + am.seats.join(',') + '"'
      + ' style="left:' + am.x + 'px;top:' + am.y + 'px" aria-hidden="true">'
      + body + patients + '</div>';
  }
  /* 住院棋子站在地圖中央醫院位置（醫院無專屬格；邏輯位置留在原格，出院回原格） */
  function hospitalHTML(v, posOf) {
    var here = posOf.map(function (pos, seat) { return pos === -2 ? seat : -1; }).filter(function (x) { return x >= 0; });
    if (!here.length) return '';
    return '<div class="rm-hospital-spot" aria-label="醫院"><span class="rm-hospital-sign">🏥 醫院</span>'
      + '<span class="rm-hospital-pawns">' + here.map(function (seat) {
          return '<span class="rm-hospital-pawn" data-seat="' + seat + '">' + pawnInner(v, seat) + '</span>';
        }).join('') + '</span></div>';
  }
  function evCardHTML() {
    var c = S.evCard; if (!c) return '';
    return '<div class="rm-evcard rm-ev-' + c.kind + '" role="status">'
      + (c.img ? '<img class="rm-ev-img" src="' + c.img + '" alt="">' : '<span class="rm-ev-icon">' + c.icon + '</span>')
      + '<div class="rm-ev-mid"><b class="rm-ev-title">' + BR.esc(c.title) + '</b>'
      + '<span class="rm-ev-text">' + BR.esc(c.text) + '</span>'
      + (c.sub ? '<small class="rm-ev-sub">' + BR.esc(c.sub) + '</small>' : '') + '</div></div>';
  }
  /* 卡片特效（一次版）：中央大卡約2秒 → 鏡頭拉近指定格/人一次 → 格上動畫 → 回到原圖。點畫面跳過。 */
  var CARD_FX_ICON = { dice: '🎲', roadblock: '🚧', turtle: '🐢', stay: '⏸️', demolish: '💥', deed: '✨', seal: '🔒',
    free: '🆓', equalize: '💰', steal: '🃏', pardon: '🕊️', sendgod: '🙏', trap: '🚓', missile: '🚀' };
  function cardFxHTML() {
    var f = S.cardFx; if (!f || f.phase === 'return') return ''; // return：鏡頭回原圖中，只藏按鈕不擋畫面
    if (f.phase === 'big') {
      return '<div class="rm-cardfx-big" data-rm="cardfx-skip" role="button" aria-label="跳過卡片動畫">'
        + '<div class="rm-cardfx-card">' + cardImg(f.card)
        + '<b>' + pname(f.seat) + '用「' + E.CARD_NAMES[f.card] + '」</b>'
        + '<span>' + BR.esc(f.text || CARD_DESC[f.card]) + '</span><small>點一下跳過</small></div></div>';
    }
    if (f.tile === null || f.tile === undefined) // 無指定目標：中央效果動畫
      return '<div class="rm-cardfx-center" data-rm="cardfx-skip" role="button" aria-label="跳過卡片動畫">'
        + '<span class="rm-cardfx-icon">' + (CARD_FX_ICON[f.card] || '✨') + '</span><b>' + BR.esc(f.text || '') + '</b></div>';
    return '<div class="rm-cardfx-skip" data-rm="cardfx-skip" role="button" aria-label="跳過卡片動畫"></div>';
  }
  function cardFxTileHTML(v) { // 格上動畫畫在地圖座標裡，跟著鏡頭拉近一起放大
    var f = S.cardFx; if (!f || f.phase !== 'effect' || f.tile === null || f.tile === undefined) return '';
    var c = tileCoords(v)[f.tile]; if (!c) return '';
    if (f.card === 'missile' && hasAsset('fx_missile')) // 生圖版：飛彈帶尾煙掉下→爆炸火球→煙塵散開→廢墟
      return '<div class="rm-cardfx-tile rm-cardfx-missile" style="left:' + (c.x * 100) + '%;top:' + (c.y * 100) + '%">'
        + '<span class="rm-cardfx-ring"></span>'
        + '<img class="rm-fx-rubble" src="' + asset('fx_rubble') + '" alt="">'
        + '<img class="rm-fx-smoke" src="' + asset('fx_smoke') + '" alt="">'
        + '<img class="rm-fx-boom" src="' + asset('fx_boom') + '" alt="">'
        + '<img class="rm-fx-missile" src="' + asset('fx_missile') + '" alt="">'
        + (f.label ? '<b>' + BR.esc(f.label) + '</b>' : '') + '</div>';
    return '<div class="rm-cardfx-tile rm-cardfx-' + f.card + '" style="left:' + (c.x * 100) + '%;top:' + (c.y * 100) + '%">'
      + '<span class="rm-cardfx-ring"></span><span class="rm-cardfx-icon">' + (CARD_FX_ICON[f.card] || '✨') + '</span>'
      + (f.label ? '<b>' + BR.esc(f.label) + '</b>' : '') + '</div>';
  }
  /* 標籤詳細程度隨縮放：全圖只看特殊格與地主色點，中距只看地名，放大才看等級/價格。
     格數少的地圖同倍率比較不擠，門檻放寬。 */
  function labelLevel(v) { // 滿屏全圖就看得到格名＋價格/房級；放大後字級補償不爆格
    return S.map.scale > 1.9 ? 'near' : S.map.scale > 1.35 ? 'mid' : 'full';
  }
  function mapHTML(v) {
    var coords = tileCoords(v), posOf = v.players.map(function (p) { return p.pos; });
    /* 顯示位置鎖定：狀態的 pos 已是目的地，但動畫還沒播到（擲骰/事件卡/排隊中的移動），
       棋子先停在該段移動的起點，任何重繪都不先畫到目的地（閃現 bug）。
       佇列裡每位玩家第一段未播的 move/police 起點就是他現在該站的格。 */
    var held = {};
    S.animQueue.forEach(function (st) {
      if ((st.kind === 'move' || st.kind === 'police') && held[st.seat] === undefined) held[st.seat] = st.from;
      if (st.kind === 'ambulance') st.seats.forEach(function (seat) { if (held[seat] === undefined) held[seat] = st.from; }); // 救護車還沒來：傷者先站在原格
    });
    Object.keys(held).forEach(function (seat) { posOf[seat] = held[seat]; });
    if (S.anim) posOf[S.anim.seat] = -1; // 移動中棋子走浮層，不在格子裡瞬移
    if (S.opening) posOf = posOf.map(function () { return -1; }); // 開局亂跑：全員走浮層
    if (S.police) posOf[S.police.seat] = S.police.phase === 'leave' ? -1 : S.police.from; // 警車來抓：先站在原地，抓進車後消失，開走後才出現在監獄格
    v.players.forEach(function (p, seat) { if (p.hospital > 0 && held[seat] === undefined && !(S.ambulance && S.ambulance.seats.indexOf(seat) >= 0)) posOf[seat] = -2; }); // 住院：棋子在中央醫院，不留在原地
    if (S.ambulance) S.ambulance.seats.forEach(function (seat) { posOf[seat] = S.ambulance.phase === 'leave' ? -1 : S.ambulance.from; }); // 救護車來載：先站原地，載上車後消失，開走後出現在醫院
    var counts = {};
    var tiles = v.tiles.map(function (t, i) {
      var c = coords[i], owner = t.owner, sealed = t.sealed > 0;
      var rb = v.roadblocks.some(function (r) { return r.pos === i; });
      var god = v.godsOnMap.filter(function (g) { return g.pos === i; })[0];
      var here = posOf.map(function (pos, seat) { return pos === i ? seat : -1; }).filter(function (x) { return x >= 0; });
      var shortName = { '大安森林公園': '大安公園', '中正紀念堂': '紀念堂', '淡水河畔': '淡水河' }[t.name] || t.name;
      var label = t.type === 'land'
        ? '<b>' + BR.esc(shortName) + '</b><span class="rm-lab-sub">' + (owner >= 0
            ? (sealed ? '查封・免租' : BUILD_NAME[t.level] + '・租' + money(E.rentOf(v, i, null)))
            : '地價' + money(E.priceOf ? E.priceOf(N.v, t) : t.price)) + '</span>' + (owner >= 0 && E.districtComplete(v, t) ? '<span class="rm-lab-full">集滿×2</span>' : '')
        : '<b>' + BR.esc(t.type === 'shop' ? '商店' : shortName) + '</b>' + (t.type === 'start' ? '<span class="rm-lab-sub">領' + money(E.salaryOf ? E.salaryOf(v) : v.salary) + '</span>' : t.type === 'shop' ? '<span class="rm-lab-sub">買賣卡片</span>' : '');
      /* 全圖時土地標籤收起，改地主色點＋等級小點（空地無主不標）；特殊格保留短名 */
      var dot = t.type === 'land' && owner >= 0
        ? '<span class="rm-owner-dot" style="background:' + pColor(v,owner).hex + '">' + (t.level > 0 ? t.level : '') + '</span>' : '';
      var bimg = '';
      if (t.type === 'land' && owner >= 0 && t.level > 0) bimg = '<img class="rm-build rm-build-' + t.level + '" src="' + asset(BUILD_IMG[t.level]) + '" alt="">';
      else if (t.type === 'police') bimg = '<img class="rm-build" src="' + asset('b_prison') + '" alt="">';
      else if (t.type === 'bank') bimg = '<img class="rm-build" src="' + asset('b_bank') + '" alt="">';
      else if (t.type === 'shop') bimg = '<span class="rm-shop-icon">🛒</span>';
      var valid = !!S.pick && ((S.pick.kind === 'tile' && validTiles(S.pick.card).indexOf(i) >= 0)
        || (S.pick.kind === 'player' && here.some(function (seat) { return validPlayers(S.pick.card).indexOf(seat) >= 0; })));
      return '<div class="rm-tile rm-tile-' + t.type + (owner >= 0 ? ' rm-owned rm-owned-full' + (E.districtComplete(v, t) ? ' rm-district-full' : '') : '') + (valid ? ' rm-valid' : '') + (S.pick && !valid ? ' rm-pick-dim' : '')
        + (here.length ? ' rm-here' : '') + (god ? ' rm-godhere' : '') + '"'
        + (S.pick ? ' data-pick-tile="' + i + '" role="button" aria-label="選' + BR.esc(t.name) + '"'
                 : ' data-info="' + i + '" role="button" aria-label="看' + BR.esc(t.name) + '詳情"')
        + ' style="left:' + (c.x * 100) + '%;top:' + (c.y * 100) + '%;width:' + (c.w * 100) + '%;height:' + (c.h * 100) + '%'
        + (owner >= 0 ? ';border-color:' + pColor(v,owner).hex + ';box-shadow:0 0 0 2px ' + pColor(v,owner).hex + ';background:' + pColor(v,owner).light : '') + '">'
        + bimg + '<span class="rm-tile-label">' + label + '</span>' + dot
        + (t.type === 'land' ? '<span class="rm-district-bar" style="background:' + districtColor(t) + '" title="' + BR.esc(t.districtName) + '"></span>' : '')
        + (sealed ? '<span class="rm-badge rm-sealed">查封 ' + t.sealed + '</span>' : '')
        + (rb ? '<span class="rm-badge rm-roadblock">🚧路障</span>' : '')
        + (god ? '<span class="rm-tile-god"><img src="' + asset('god_' + god.type) + '" alt=""><b>' + E.GOD_NAMES[god.type] + '</b></span>' : '')
        + here.map(function (seat, k) { return pawnHTML(v, seat, k, here.length); }).join('')
        + '</div>';
    }).join('');
    var mapKey = hasAsset('map' + v.playerCount) ? 'map' + v.playerCount : 'map2'; // 直向景觀三種人數共用
    var route = ''; // 格子相鄰排四邊，路線一看就懂，不再畫虛線穿格
    return '<section class="rm-mapwrap rm-z-' + labelLevel(v) + ' rm-n' + v.tiles.length + ' rm-p' + v.playerCount + ((S.cardFx || S.police || S.ambulance) ? ' rm-fx-hide-btns' : '') + (S.pick ? ' rm-picking' : '') + '" id="rm-mapwrap"><div class="rm-map" id="rm-map">'
      + (hasAsset(mapKey) ? '<img class="rm-mapimg" src="' + asset(mapKey) + '" alt="台北地圖" draggable="false">' : '<div class="rm-mapfallback">台北市</div>')
      + route + tiles + hospitalHTML(v, posOf) + cardFxTileHTML(v) + movingPawnHTML(v) + openingHTML(v) + '</div>'
      + bottomHTML(v)
      + (S.pick ? '<div class="rm-pickbar"><b>' + E.CARD_NAMES[S.pick.card] + '：'
          + (S.pick.kind === 'tile' ? '點地圖上亮起來的格子' : '點亮起來的棋子，或點上方玩家') + '</b>'
          + '<button type="button" data-rm="pick-cancel">取消</button></div>' : '')
      + policeHTML(v) + ambulanceHTML(v)
      + (S.diceShown ? diceHTML(S.diceShown.dice, S.diceShown.seat) : '')
      + evCardHTML() + cardFxHTML()
      + (S.toast ? '<div class="rm-toast">' + S.toast + '</div>' : '')
      + '</section>';
  }
  function diceHTML(dice, seat) {
    var pips = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
    var sum = dice.reduce(function (a, d) { return a + d; }, 0);
    return '<div class="rm-dicewrap"><b class="rm-dice-who">' + (seat !== undefined ? pname(seat) + '擲骰子' : '') + '</b>' + dice.map(function (d) {
      var cells = '';
      for (var i = 0; i < 9; i++) cells += '<i class="' + (pips[d].indexOf(i) >= 0 ? 'on' : '') + '"></i>';
      return '<span class="rm-die">' + cells + '</span>';
    }).join('') + '<b>' + (dice.length > 1 ? dice.join('＋') + '＝' : '') + sum + ' 步</b></div>';
  }
  function playersHTML(v) { // 上方玩家列變細：一行小牌（頭像＋名字＋現金＋卡數），點開看資訊含卡片
    return '<section class="rm-players rm-players-' + v.players.length + '" style="grid-template-columns:repeat(' + v.players.length + ',minmax(0,1fr))">' + v.players.map(function (p, i) {
      var w = N.who[i] || {}, host = N.mode !== 'solo' && w.id === N.hostId, off = NET.off(i);
      var turn = v.phase !== 'over' && v.turn === i && !p.bankrupt;
      var status = p.bankrupt ? '破產' : p.jail > 0 ? '監獄' + p.jail : p.hospital > 0 ? '醫院' : p.turtle ? '烏龜剩' + (p.turtle === true ? 1 : p.turtle) + '回合' : '';
      var pickable = !!S.pick && S.pick.kind === 'player';
      var pickOk = pickable && validPlayers(S.pick.card).indexOf(i) >= 0;
      return '<div class="rm-player' + (turn ? ' rm-turn' + (i === N.me ? ' rm-turn-me' : '') : '') + (p.bankrupt ? ' rm-bankrupt' : '')
        + (pickOk ? ' rm-player-pick' : pickable ? ' rm-pick-dim' : '') + '"'
        + (pickable ? ' data-rm="pick-player" data-v="' + i + '" role="button" aria-label="選' + BR.esc(p.name) + '"'
                    : ' data-rm="player-info" data-v="' + i + '" role="button" aria-label="看' + BR.esc(p.name) + '資訊"')
        + ' style="border-top:4px solid ' + pColor(v,i).hex + '">'
        + BR.hostAvatar(BR.avatarSVG(p.avatar, 24, p.name), host, off)
        + '<span class="rm-player-mid"><b>' + pnameFull(i) + '</b><span class="rm-cash">' + money(p.cash) + '</span></span>'
        + '<span class="rm-player-card">卡 ' + p.cardCount + '</span>'
        + (status ? '<span class="rm-player-status">' + status + '</span>' : '')
        + (p.god ? '<span class="rm-godtag"><img src="' + asset('god_' + p.god.type) + '" alt="">' + E.GOD_NAMES[p.god.type] + p.god.left + '</span>' : '')
        + '</div>';
    }).join('') + '</section>';
  }
  function waitText(v) {
    if (N.lost) return BR.lostText ? BR.lostText(N.lost) : '連線中斷，正在重連…';
    if (v.phase === 'over') return '比賽結束';
    if (NET.auto()) return '電腦幫你玩中';
    if (v.turn !== N.me && NET.off(v.turn) === 2) return pname(v.turn) + ' 斷線了，等他回來…';
    if (N.me >= 0 && v.players[N.me].bankrupt) return '你破產了，觀戰中・等 ' + pname(v.turn) + ' 行動';
    if (myTurn() || (N.me >= 0 && v.turn === N.me && !NET.auto())) {
      var meW = v.players[N.me];
      if (v.phase === 'roll' && meW && meW.jail > 0) return '你在監獄・服刑中';
      if (v.phase === 'roll' && meW && meW.hospital > 0) return '你在醫院・住院中';
      return v.phase === 'roll' ? '輪到你擲骰子' : '輪到你行動';
    }
    if (N.me < 0) return '👀 觀戰中・等 ' + pname(v.turn) + ' 行動';
    return '等 ' + pname(v.turn) + ' ' + (BR.paceThink ? BR.paceThink() : '思考中')
      + '…已等 ' + (BR.thinkSecs ? BR.thinkSecs('richman/' + N.round + '/' + v.ply + '/' + v.turn) : 0) + ' 秒';
  }
  function pendingHTML(v) {
    if (!myTurn() || !v.pending) return '';
    var t = v.tiles[v.pending.tile], me = v.players[N.me];
    if (v.pending.kind === 'freeCard') {
      return '<section class="rm-pending"><b>🆓 要用免費卡嗎？</b>'
        + '<span>停在' + pname(v.pending.owner) + '的「' + BR.esc(t.name) + '」，過路費 ' + money(v.pending.rent) + '。用免費卡免付，不用就照付。</span>'
        + '<div class="rm-pending-btns"><button type="button" class="rm-bigbtn rm-buy" data-rm="free-card">用免費卡免付</button>'
        + '<button type="button" class="rm-bigbtn" data-rm="decline">不用，付 ' + money(v.pending.rent) + '</button></div></section>';
    }
    if (v.pending.kind === 'pardonUse') {
      return '<section class="rm-pending"><b>🕊️ 要用免罪卡嗎？</b>'
        + '<span>' + (v.pending.jail > 0 ? '你進監獄了（關 ' + v.pending.jail + ' 回合，不能保釋）' : '你住院了（1 回合）') + '。用免罪卡立刻出來，不用就照關／照住院。</span>'
        + '<div class="rm-pending-btns"><button type="button" class="rm-bigbtn rm-buy" data-rm="pardon">用免罪卡出來</button>'
        + '<button type="button" class="rm-bigbtn" data-rm="decline">不用</button></div></section>';
    }
    if (v.pending.kind === 'bankPass') {
      var dep = me.deposit || 0;
      var btn = function (op, amt, label, dis) {
        return '<button type="button" class="rm-bigbtn" data-rm="bank-pass" data-op="' + op + '" data-amt="' + amt + '"' + (dis ? ' disabled' : '') + '>' + label + '</button>';
      };
      return '<section class="rm-pending rm-bank-pending"><b>🏦 經過銀行</b>'
        + '<span>現金 ' + money(me.cash) + '・存款 ' + money(dep) + '・選完繼續走 ' + v.pending.remaining + ' 步</span>'
        + '<div class="rm-bank-grid">'
        + btn('deposit', 500, '存 $500', me.cash < 500) + btn('deposit', 1000, '存 $1,000', me.cash < 1000) + btn('deposit', 'all', '存全部', me.cash <= 0)
        + btn('withdraw', 500, '領 $500', dep < 500) + btn('withdraw', 1000, '領 $1,000', dep < 1000) + btn('withdraw', 'all', '領全部', dep <= 0)
        + '</div><button type="button" class="rm-bigbtn" data-rm="bank-pass" data-op="none">不動作，繼續走</button></section>';
    }
    if (v.pending.kind === 'bankLoan')
      return '<section class="rm-pending rm-bank-pending"><b>🏦 停在銀行</b>'
        + '<span>可以貸款 ' + money(E.LOAN_AMOUNT) + '，結算扣本金＋利息 ' + money(E.LOAN_DUE) + '・你有現金 ' + money(me.cash) + '</span>'
        + '<div class="rm-pending-btns"><button type="button" class="rm-bigbtn rm-buy" data-rm="bank-loan">貸款 ' + money(E.LOAN_AMOUNT) + '</button>'
        + '<button type="button" class="rm-bigbtn" data-rm="decline">不貸</button></div></section>';
    if (v.pending.kind === 'bankRepay')
      return '<section class="rm-pending rm-bank-pending"><b>🏦 停在銀行</b>'
        + '<span>你欠貸款 ' + money(me.loan || 0) + '・你有現金 ' + money(me.cash) + (me.cash < (me.loan || 0) ? '（現金不夠還）' : '') + '</span>'
        + '<div class="rm-pending-btns"><button type="button" class="rm-bigbtn rm-buy" data-rm="bank-repay"' + (me.cash >= (me.loan || 0) ? '' : ' disabled') + '>還款 ' + money(me.loan || 0) + '</button>'
        + '<button type="button" class="rm-bigbtn" data-rm="decline">先不還</button></div></section>';
    if (v.pending.kind === 'shop') {
      var cf = S.shopConfirm;
      if (cf && E.CARDS.indexOf(cf.card) >= 0) {
        var amt = cf.op === 'buy' ? E.cardPriceOf(v, cf.card) : E.cardSellPriceOf(v, cf.card);
        return '<section class="rm-pending rm-shop-pending"><b>🛒 卡片商店</b>'
          + '<span>確定' + (cf.op === 'buy' ? '買' : '賣') + '「' + E.CARD_NAMES[cf.card] + '」' + money(amt) + '？現金 ' + money(me.cash) + '・手牌 ' + me.cardCount + '／' + E.HAND_MAX + ' 張</span>'
          + '<div class="rm-pending-btns"><button type="button" class="rm-bigbtn rm-buy" data-rm="shop-confirm">確定' + (cf.op === 'buy' ? '買' : '賣') + '</button>'
          + '<button type="button" class="rm-bigbtn" data-rm="shop-back">返回</button></div></section>';
      }
      return '<section class="rm-pending rm-shop-pending"><b>🛒 卡片商店</b>'
        + '<span>現金 ' + money(me.cash) + '・手牌 ' + me.cardCount + '／' + E.HAND_MAX + ' 張・價格含物價指數 ' + E.priceIndexPct(v) + '，賣出半價</span>'
        + '<div class="rm-shop-grid">' + E.CARDS.map(function (c) {
            var bp = E.cardPriceOf(v, c), sp = E.cardSellPriceOf(v, c), owned = (me.cards || []).filter(function (x) { return x === c; }).length;
            return '<div class="rm-shop-item">' + cardImg(c) + '<b>' + E.CARD_NAMES[c] + (owned ? ' ×' + owned : '') + '</b>'
              + '<button type="button" data-rm="shop-buy" data-v="' + c + '"' + (me.cash >= bp && me.cardCount < E.HAND_MAX ? '' : ' disabled') + '>買 ' + money(bp) + '</button>'
              + '<button type="button" data-rm="shop-sell" data-v="' + c + '"' + (owned ? '' : ' disabled') + '>賣 ' + money(sp) + '</button></div>';
          }).join('') + '</div>'
        + '<button type="button" class="rm-bigbtn rm-buy" data-rm="decline">離開商店</button></section>';
    }
    if (v.pending.kind === 'buy') {
      var bp = E.districtProgress(v, t, N.me);
      return '<section class="rm-pending"><b>停在「' + BR.esc(t.name) + '」</b>'
        + '<span>地價 ' + money(v.pending.price || t.price) + '（含物價指數 ' + (E.priceIndexPct ? E.priceIndexPct(v) : 100) + '）・你有現金 ' + money(me.cash) + '・' + BR.esc(t.districtName)
        + '（你已買 ' + bp.mine + '/' + bp.total + '，集滿過路費加倍）</span>'
        + '<div class="rm-pending-btns"><button type="button" class="rm-bigbtn rm-buy" data-rm="buy-build"' + (me.cash >= (v.pending.price || t.price) + (v.pending.buildCost || 0) ? '' : ' disabled') + '>買地＋蓋一級 ' + money((v.pending.price || t.price) + (v.pending.buildCost || 0)) + '</button>'
        + '<button type="button" class="rm-bigbtn rm-buy" data-rm="buy">只買地 ' + money(v.pending.price || t.price) + '</button>'
        + '<button type="button" class="rm-bigbtn" data-rm="decline">不買</button></div></section>';
    }
    var rent = E.rentOf(v, v.pending.tile, null); // 自己地過路費（不含付款者神明）
    return '<section class="rm-pending"><b>你的「' + BR.esc(t.name) + '」</b>'
      + '<span>蓋成' + BUILD_NAME[t.level + 1] + '要 ' + money(v.pending.cost) + '・你有現金 ' + money(me.cash) + '・現在過路費約 ' + money(rent) + '</span>'
      + '<div class="rm-pending-btns"><button type="button" class="rm-bigbtn rm-buy" data-rm="upgrade">蓋房子 ' + money(v.pending.cost) + '</button>'
      + '<button type="button" class="rm-bigbtn" data-rm="decline">先不蓋</button></div></section>';
  }
  /* 底部操作在地圖中間按鈕組（全人數可拖曳），地圖滿屏到最下方。待決定（買地/銀行）與抽屜是覆蓋層，不佔地圖高度。 */
  function fabPos() { // 骰子+卡片整組位置（比例，記住上次拖到的地方，全人數）
    if (!S.fabPos) {
      var saved = null; try { saved = JSON.parse(localStorage.getItem('catmj-richman-fab')); } catch (e) {}
      S.fabPos = saved && isFinite(saved.x) && isFinite(saved.y)
        ? { x: Math.max(0.42, Math.min(0.58, saved.x)), y: Math.max(0.1, Math.min(0.9, saved.y)) } : { x: 0.5, y: 0.62 };
    }
    return S.fabPos;
  }
  function bottomHTML(v) { // 全人數：骰子+卡片+資產+歷程地圖中間整組可拖曳，不用點兩次（原3/4人行動收合廢除）
    var me = N.me >= 0 ? v.players[N.me] : null, mine = myTurn();
    var pos = fabPos(), main2 = '', status2 = '';
    if (isSpec()) {
      var takes2 = N.who.map(function (_, i) { return i; }).filter(function (i) { return NET.canTakeover(i); });
      status2 = waitText(v);
      main2 = takes2.length && N.me < 0 ? takes2.map(function (i) {
        return '<button type="button" class="rm-fabbtn rm-fab-roll" data-rm="takeover" data-v="' + i + '">接管 ' + BR.esc(v.players[i].name) + '</button>';
      }).join('') : '';
    } else if (v.phase === 'roll') {
      if (me.jail > 0) main2 = (me.cards && me.cards.indexOf('pardon') >= 0 ? '<button type="button" class="rm-fabbtn" data-rm="pardon"' + (mine ? '' : ' disabled') + '>🕊️ 免罪卡</button>' : '')
        + '<button type="button" class="rm-fabbtn rm-fab-roll" data-rm="roll"' + (mine ? '' : ' disabled') + '>服刑（剩' + me.jail + '）</button>';
      else if (me.hospital > 0) main2 = (me.cards && me.cards.indexOf('pardon') >= 0 ? '<button type="button" class="rm-fabbtn" data-rm="pardon"' + (mine ? '' : ' disabled') + '>🕊️ 免罪卡</button>' : '')
        + '<button type="button" class="rm-fabbtn rm-fab-roll" data-rm="roll"' + (mine ? '' : ' disabled') + '>住院・付 ' + money(E.HOSPITAL_FEE) + '</button>';
      else main2 = '<button type="button" class="rm-fabbtn rm-fab-roll" data-rm="roll"' + (mine ? '' : ' disabled') + '>🎲 擲骰子</button>';
      status2 = mine ? '輪到你・先用卡或擲骰' : waitText(v);
    } else { status2 = v.pending ? '選完就自動換人' : waitText(v); }
    return '<div class="rm-fabgroup rm-fab-p' + v.playerCount + (mine && v.phase === 'roll' ? ' rm-fab-mine' : '') + '" id="rm-fabgroup"'
      + ' style="left:' + (pos.x * 100) + '%;top:' + (pos.y * 100) + '%" aria-label="骰子與卡片，可拖曳">'
      + '<span class="rm-fab-grip" aria-hidden="true">⠿</span><span class="rm-fab-status">' + status2 + '</span>'
      + '<div class="rm-fab-row">' + main2
      + (isSpec() ? '' : '<button type="button" class="rm-fabbtn" data-rm="cards"' + (mine && v.phase === 'roll' ? '' : ' disabled') + '>🃏 卡片（' + me.cardCount + '）</button>')
      + '</div><div class="rm-fab-row"><button type="button" class="rm-fabbtn rm-fab-assets" data-rm="assets">資產</button>'
      + '<button type="button" class="rm-fabbtn rm-fab-assets" data-rm="history">📜 歷程</button></div>'
      + '<div class="rm-fab-row rm-mapctl" role="group" aria-label="鏡頭模式">'
      + '<button type="button" class="rm-fabbtn rm-fab-assets' + (S.map.mode !== 'follow' ? ' rm-mapctl-on' : '') + '" data-rm="map-fixed" aria-pressed="' + (S.map.mode !== 'follow') + '">固定鏡頭</button>'
      + '<button type="button" class="rm-fabbtn rm-fab-assets' + (S.map.mode === 'follow' ? ' rm-mapctl-on' : '') + '" data-rm="map-follow" aria-pressed="' + (S.map.mode === 'follow') + '">跟隨目標</button></div>'
      + ((me && v.bankEnabled && (me.loan || 0) > 0 && v.phase === 'roll' && !v.pending)
          ? '<button type="button" class="rm-fabbtn" data-rm="bank-repay"' + (mine && me.cash >= me.loan ? '' : ' disabled') + '>🏦 還貸款 ' + money(me.loan) + '</button>' : '')
      + (isSpec() ? specsLine() : '')
      + '</div>';
  }
  function specsLine() {
    var specs = (N.seats || []).filter(function (s) { return s.spec && s.on; });
    return specs.length ? '<span class="rm-specs">👀 觀戰：' + specs.map(function (s) { return BR.esc(s.name); }).join('、') + '</span>' : '';
  }
  /* ---------- 卡片 ---------- */
  function cardUsable(v, card) {
    if (!myTurn()) return '還沒輪到你';
    if (v.phase !== 'roll') return '移動後不能用卡（行動前才能用）';
    var me = v.players[N.me];
    if (card === 'free') return '付過路費時自動用';
    if (card === 'dice' && me.turtle) return '烏龜生效中，只能走1步';
    if (card === 'dice' && (v.phase !== 'roll' || me.jail > 0 || me.hospital > 0)) return '擲骰前才能用';
    if (card === 'steal' && (me.cards || []).length >= E.HAND_MAX) return '手牌滿了，先用掉一張';
    if (card === 'stay' && v.phase !== 'roll') return '行動前才能用（原地停一回合）';
    if (card === 'stay' && (me.jail > 0 || me.hospital > 0)) return '監獄／醫院中不能用，要服滿或免罪卡';
    if (card === 'pardon' && !(me.jail > 0 || me.hospital > 0)) return '不在監獄／醫院';
    if (card === 'deed') { var ct = v.tiles[me.pos];
      if (!ct || ct.type !== 'land' || ct.owner < 0 || ct.owner === N.me) return '要站在別人的土地上才能用';
      if (me.cash < deedTotal(v, ct)) return '現金不夠買腳下「' + ct.name + '」' + money(deedTotal(v, ct)) + '，還差 ' + money(deedTotal(v, ct) - me.cash); }
    // 請神送神卡永遠可點：點開跳選項，不能請的逐位講原因（disabled 點了沒反應會被當壞掉）
    return '';
  }
  function deedQuote(v, t) { return E.deedPriceOf ? E.deedPriceOf(v, t) : { land: t.price, building: 0, level: t.level || 0, total: t.price }; }
  function deedTotal(v, t) { return deedQuote(v, t).total; }
  function validTiles(card) {
    var v = N.v; if (!v) return [];
    return v.tiles.map(function (t, i) { return i; }).filter(function (i) {
      var t = v.tiles[i];
      if (card === 'roadblock') return i > 0 && !v.roadblocks.some(function (r) { return r.pos === i; });
      if (card === 'demolish') return t.type === 'land' && t.owner >= 0 && t.owner !== N.me && t.level > 0;
      if (card === 'seal') return t.type === 'land' && t.owner >= 0 && t.owner !== N.me && t.sealed === 0;
      if (card === 'missile') return true; // 打任一格
      return false;
    });
  }
  function validPlayers(card) {
    var v = N.v; if (!v) return [];
    return v.players.map(function (p, i) { return i; }).filter(function (i) {
      if (v.players[i].bankrupt) return false;
      if (card === 'turtle') return !v.players[i].turtle; // 烏龜可對自己用
      if (i === N.me) return false;
      if (card === 'steal') return v.players[i].cardCount > 0;
      if (card === 'trap') return !(v.players[i].jail > 0);
      return true;
    });
  }
  function noTileReason(card) { // 沒有可選地時講清楚原因，不只說沒有
    var v = N.v, me = v.players[N.me];
    var others = v.tiles.filter(function (t) { return t.type === 'land' && t.owner >= 0 && t.owner !== N.me; });
    if (card === 'demolish') return others.length ? '拆屋卡：別人的地都是空地，沒房子可拆' : '拆屋卡：別人還沒有地';
    if (card === 'seal') return others.length ? '查封卡：別人的地都查封中' : '查封卡：別人還沒有地';
    return E.CARD_NAMES[card] + '：現在沒有可以選的地';
  }
  function noPlayerReason(card) {
    var v = N.v;
    if (card === 'steal') return '搶奪卡：別人都沒卡可搶';
    if (card === 'trap') return '陷害卡：別人都已經在監獄了';
    if (card === 'turtle') return '烏龜卡：大家都已經中烏龜了';
    return E.CARD_NAMES[card] + '：現在沒有可以選的人';
  }
  function tilePickReason(card, i) { // 點到不可選格：講清楚為什麼
    var v = N.v, t = v.tiles[i], me = v.players[N.me];
    if (card === 'missile') return '';
    if (card === 'roadblock') return i === 0 ? '起點不能放路障，點其他亮起來的格子' : '這格已經有路障了，點其他亮起來的格子';
    if (t.type !== 'land') return '「' + t.name + '」不是土地，點亮起來的土地';
    if (t.owner < 0) return '「' + t.name + '」還沒有地主，點別人有主的地';
    if (t.owner === N.me) return '「' + t.name + '」是你自己的地，點別人的地';
    if (card === 'demolish' && t.level <= 0) return '「' + t.name + '」是空地、沒房子可拆，點有房子的地';
    if (card === 'seal' && t.sealed > 0) return '「' + t.name + '」已經查封中，點其他地';
    return '這格不能選，點亮起來的格子';
  }
  function playerPickReason(card, i) {
    var v = N.v;
    if (card === 'turtle' && v.players[i].turtle) return (i === N.me ? '你' : v.players[i].name) + ' 已經中烏龜了，點其他人';
    if (card === 'trap' && v.players[i].jail > 0) return v.players[i].name + ' 已經在監獄了，點其他人';
    if (i === N.me) return '不能對自己用，點亮起來的棋子或玩家';
    if (v.players[i].bankrupt) return v.players[i].name + ' 已破產，點其他人';
    if (card === 'steal' && !v.players[i].cardCount) return v.players[i].name + ' 沒卡可搶，點有卡的人';
    return '這個人不能選，點亮起來的棋子或玩家';
  }
  function cardChips(cards) { // 公開卡片小圖＋名稱（對手資訊/資產用）
    if (!cards || !cards.length) return '<small>身上沒有卡片</small>';
    return '<div class="rm-cardchips">' + cards.map(function (c) {
      return '<span class="rm-cardchip">' + cardImg(c) + '<b>' + E.CARD_NAMES[c] + '</b></span>';
    }).join('') + '</div>';
  }
  function playerLandsHTML(v, i) {
    var lands = v.tiles.filter(function (t) { return t.type === 'land' && t.owner === i; });
    if (!lands.length) return '<small>還沒有地</small>';
    var byDistrict = {};
    lands.forEach(function (t) { (byDistrict[t.district] = byDistrict[t.district] || []).push(t); });
    return Object.keys(byDistrict).map(function (d) {
      var ts = byDistrict[d], prog = E.districtProgress(v, ts[0], i);
      return '<span class="rm-district-group"><i style="background:' + districtColor(ts[0]) + '"></i><b>'
        + BR.esc(ts[0].districtName) + ' ' + prog.mine + '/' + prog.total
        + (prog.complete ? '・集滿，過路費×2' : '') + '</b>：'
        + ts.map(function (t) { return BR.esc(t.name) + '（' + BUILD_NAME[t.level] + (t.sealed ? '・查封' : '') + '）'; }).join('、') + '</span>';
    }).join('');
  }
  function sheetHTML(v) {
    if (!S.sheet) return '';
    var me = v.players[N.me] || { cards: [], cardCount: 0, pos: 0, cash: 0 }, head = '<div class="rm-sheet-title"><b>'
      + (S.sheet === 'assets' ? '看資產' : S.sheet === 'player-info' ? '玩家資訊' : S.sheet === 'tile-info' ? '格子詳情' : '用卡片') + '</b>'
      + '<button type="button" data-rm="sheet-close">收起</button></div>';
    var body = '';
    if (S.sheet === 'assets') {
      body = v.players.map(function (p, i) {
        return '<div class="rm-asset-row"><b style="color:' + pColor(v,i).hex + '">' + pnameFull(i) + '</b>'
          + '<span>現金 ' + money(p.cash) + '・總資產 ' + money(totalOf(p)) + (N.v.bankEnabled && (p.deposit || 0) ? '・存款 ' + money(p.deposit) : '') + (N.v.bankEnabled && (p.loan || 0) ? '・貸款扣 ' + money(p.loan) : '') + '・卡 ' + p.cardCount + ' 張</span>'
          + playerLandsHTML(v, i) + cardChips(p.cards) + '</div>';
      }).join('');
    } else if (S.sheet === 'player-info') {
      var pi = S.playerInfo, pp = v.players[pi];
      if (!pp) body = '<p class="rm-note">點上方玩家看資訊。</p>';
      else {
        var lands2 = v.tiles.filter(function (t) { return t.type === 'land' && t.owner === pi; });
        var maxLv = lands2.reduce(function (a, t) { return Math.max(a, t.level); }, 0);
        var st2 = pp.bankrupt ? '・已破產' : pp.jail > 0 ? '・監獄剩 ' + pp.jail + ' 回合' : pp.hospital > 0 ? '・住院中' : pp.turtle ? '・中烏龜剩 ' + (pp.turtle === true ? 1 : pp.turtle) + ' 回合' : '';
        body = '<div class="rm-asset-row"><b style="color:' + pColor(v,pi).hex + '">' + pnameFull(pi) + st2 + '</b>'
          + '<span>現金 ' + money(pp.cash) + (N.v.bankEnabled && (pp.deposit || 0) ? '・存款 ' + money(pp.deposit) : '') + (N.v.bankEnabled && (pp.loan || 0) ? '・貸款扣 ' + money(pp.loan) : '') + '・總資產 ' + money(totalOf(pp)) + '</span>'
          + '<span>土地 ' + lands2.length + ' 塊' + (lands2.length ? '・房子最高 ' + maxLv + ' 級' : '')
          + (pp.god ? '・' + E.GOD_NAMES[pp.god.type] + '附身剩 ' + pp.god.left + ' 回合' : '') + '</span>'
          + playerLandsHTML(v, pi)
          + '<b class="rm-player-cards-title">' + (pi === N.me ? '你身上的卡片' : '他身上的卡片') + '（' + pp.cardCount + ' 張）</b>'
          + cardChips(pp.cards) + '</div>';
      }
    } else if (S.sheet === 'tile-info') {
      var ti = S.tileInfo, t = v.tiles[ti];
      if (!t) body = '<p class="rm-note">點地圖上的格子看詳情。</p>';
      else if (t.type !== 'land') {
        var desc = { start: '經過或停下領 ' + money(E.salaryOf ? E.salaryOf(v) : v.salary) + '（初始資金的 15%）並抽一張卡；財神雙倍、窮神不領', chance: '停下先抽一張卡，再抽機會事件',
          fate: '停下抽命運，可能住院或補稅罰款', police: '停下被抓進監獄，關 2 回合不能保釋',
          bank: '停下可貸款 $3,000（結算扣 $3,300）或還款；經過可存錢領錢，存款過起點 +10% 利息', shop: '停下買賣卡片，賣出半價，價格跟物價指數漲' }[t.type] || '';
        body = '<div class="rm-asset-row"><b>' + BR.esc(t.name) + '</b><span>' + desc + '</span></div>';
      } else {
        var rent = t.owner >= 0 ? E.rentOf(v, ti, N.me >= 0 && N.me !== t.owner ? N.me : null) : 0;
        var progSeat = t.owner >= 0 ? t.owner : N.me;
        var prog = E.districtProgress(v, t, progSeat);
        var progText = '<br><span class="rm-district-group"><i style="background:' + districtColor(t) + '"></i>'
          + BR.esc(t.districtName) + '（地圖上同色小條）進度 '
          + (progSeat >= 0 ? (progSeat === N.me ? '你' : BR.esc(v.players[progSeat].name)) + '已買 ' : '')
          + prog.mine + '/' + prog.total
          + (prog.complete ? '・已集滿，過路費加倍中' : '・集滿這一區過路費加倍') + '</span>';
        body = '<div class="rm-asset-row"><b>' + BR.esc(t.name) + '</b>'
          + '<span>' + BR.esc(t.districtName) + '・地價 ' + money(E.priceOf ? E.priceOf(v, t) : t.price) + '（物價指數 ' + (E.priceIndexPct ? E.priceIndexPct(v) : 100) + '）</span>'
          + '<small>' + (t.owner >= 0
              ? '地主：' + BR.esc(v.players[t.owner].name) + (t.owner === N.me ? '（你）' : '')
                + '<br>房子：' + (t.level > 0 ? '第 ' + t.level + ' 級・' + BUILD_NAME[t.level] : '空地（還沒蓋房）')
                + '<br>走過去過路費：' + (t.sealed ? '查封中（' + t.sealed + ' 回合不收租）'
                    : (N.me >= 0 && t.owner !== N.me && me.god && me.god.type === 'wealth') ? '你有財神，免付（原價 ' + money(E.rentOf(v, ti, null)) + '）'
                    : money(rent) + (N.me >= 0 && t.owner !== N.me && me.god && me.god.type === 'poor' ? '（含窮神雙倍）' : '')
                      + (N.me >= 0 && t.owner !== N.me && (me.cards || []).indexOf('free') >= 0 ? '，你有免費卡可抵' : ''))
                + (E.districtComplete(v, t) ? '（集滿一區，雙倍已含）' : '')
                + (t.level < 4 ? '<br>再蓋一級（' + BUILD_NAME[t.level + 1] + '）約 ' + money(E.buildCostOf ? E.buildCostOf(t, v) : 0) : '<br>已是旅館，最高級')
                + (t.owner !== N.me ? '<br>購地卡只能買你站著的這塊地，強買價：地價 ' + money(deedQuote(v, t).land) + (deedQuote(v, t).building ? '＋房子 ' + money(deedQuote(v, t).building) : '') + '＝' + money(deedQuote(v, t).total) : '')
              : '地主：還沒有人買<br>房子：空地<br>停下來可以買，地價 ' + money(E.priceOf ? E.priceOf(v, t) : t.price)) + progText + '</small></div>';
      }
    } else if (S.sheet === 'cards') {
      /* 手牌逐張顯示（不合併同種）：有幾張看得到幾張（上限10張） */
      var canDiscard = myTurn() && v.phase === 'roll';
      body = (me.cards || []).length ? '<p class="rm-note">你的手牌 ' + me.cards.length + '／' + E.HAND_MAX + ' 張，點一張用；行動前可丟棄（不耗回合）' + (me.cards.length >= E.HAND_MAX ? '，滿手丟掉才能再抽新卡' : '') + '</p>'
        + '<div class="rm-cardgrid">' + me.cards.map(function (c) {
        var why = cardUsable(v, c);
        return '<div class="rm-cardwrap"><button type="button" class="rm-card" data-rm="card" data-v="' + c + '"' + (why ? ' disabled' : '') + '>'
          + cardImg(c) + '<b>' + E.CARD_NAMES[c] + '</b>'
          + '<span>' + CARD_DESC[c] + '</span>' + (why ? '<small>' + why + '</small>' : '') + '</button>'
          + '<button type="button" class="rm-discard" data-rm="card-discard" data-v="' + c + '"' + (canDiscard ? '' : ' disabled') + '>🗑 丟棄</button></div>';
      }).join('') + '</div>' : '<p class="rm-note">你現在沒有卡片。經過起點或停在機會格可以抽卡。</p>';
    } else if (S.sheet === 'card-dice') {
      var range = E.diceStepsRange ? E.diceStepsRange(v) : { min: 2, max: 12 };
      var stepOpts = []; for (var sn = range.min; sn <= range.max; sn++) stepOpts.push(sn);
      body = '<p class="rm-note">遙控骰子：選要走幾步（' + range.min + '～' + range.max + ' 步）</p><div class="rm-stepgrid">'
        + stepOpts.map(function (n) {
            var t = v.tiles[(me.pos + n) % v.tiles.length];
            return '<button type="button" data-rm="card-dice" data-v="' + n + '"><b>' + n + ' 步</b><span>' + BR.esc(t.name) + '</span></button>';
          }).join('') + '</div><button type="button" class="rm-cancel" data-rm="cards">返回</button>';
    } else if (S.sheet === 'card-sendgod') {
      var sgo = E.sendgodOptions ? E.sendgodOptions(v, N.me) : null;
      var inviteBtns = sgo ? sgo.invite.map(function (o) {
        return o.ok ? '<button type="button" data-rm="card-sendgod" data-v="invite:' + o.type + '"><b>請' + o.name + '來</b></button>'
          : '<button type="button" disabled><b>' + o.name + '請不到</b><span>' + o.reason + '</span></button>';
      }).join('') : '';
      body = '<p class="rm-note">請神送神卡：' + (me.god ? '你身上是' + E.GOD_NAMES[me.god.type] + '（剩 ' + me.god.left + ' 回合）' + (sgo && sgo.canSend ? '' : '，好神不用送，請別位好神會換掉他') : '你身上沒有神明') + '</p>'
        + '<div class="rm-targetrow">'
        + (sgo && sgo.canSend ? '<button type="button" data-rm="card-sendgod" data-v="send"><b>送走' + E.GOD_NAMES[me.god.type] + '</b></button>' : '')
        + inviteBtns
        + '</div><button type="button" class="rm-cancel" data-rm="cards">返回</button>';
    } else if (S.sheet === 'deed-confirm') {
      var dt = v.tiles[S.deedTile], dq2 = dt ? deedQuote(v, dt) : null;
      body = dt ? '<p class="rm-note">購地卡強買「' + BR.esc(dt.name) + '」？<br>地主：' + BR.esc(v.players[dt.owner].name)
        + '<br>房子：' + (dt.level > 0 ? '第 ' + dt.level + ' 級・' + BUILD_NAME[dt.level] + '（買下後保留歸你）' : '空地')
        + (dt.sealed ? '<br>查封中，剩 ' + dt.sealed + ' 回合不收租（買下後照舊）' : '')
        + '<br>地價 ' + money(dq2.land) + (dq2.building ? '＋建築價值 ' + money(dq2.building) : '') + '＝<b>總價 ' + money(dq2.total) + '</b>'
        + '<br>你的現金 ' + money(me.cash) + '，買完剩 ' + money(me.cash - dq2.total) + '</p>'
        + '<div class="rm-pending-btns"><button type="button" class="rm-bigbtn rm-buy" data-rm="deed-confirm">確定強買 ' + money(dq2.total) + '</button>'
        + '<button type="button" class="rm-bigbtn" data-rm="deed-back">返回</button></div>'
        : '<p class="rm-note">這塊地不能買了。</p><button type="button" class="rm-cancel" data-rm="cards">返回</button>';
    } else if (S.sheet === 'discard-confirm') {
      body = '<p class="rm-note">確定丟棄「' + E.CARD_NAMES[S.cardSel] + '」嗎？<br>丟掉就沒了，不耗回合，滿手丟掉才能再抽新卡。</p>'
        + '<div class="rm-pending-btns"><button type="button" class="rm-bigbtn rm-buy" data-rm="discard-confirm">確定丟棄</button>'
        + '<button type="button" class="rm-bigbtn" data-rm="cards">不要丟，返回</button></div>';
    } else if (S.sheet === 'card-confirm') {
      body = '<p class="rm-note">要用「' + E.CARD_NAMES[S.cardSel] + '」嗎？<br>' + CARD_DESC[S.cardSel] + '</p>'
        + '<div class="rm-pending-btns"><button type="button" class="rm-bigbtn rm-buy" data-rm="card-confirm">用這張卡</button>'
        + '<button type="button" class="rm-bigbtn" data-rm="cards">返回</button></div>';
    }
    return '<section class="rm-sheet">' + head + body + '</section>';
  }
  function appHTML(v) {
    var sub = N.mode === 'solo' ? roundProgress(v)
      : BR.esc(N.roomName || '') + '・' + roundProgress(v);
    return '<div class="rm-app">'
      + '<header class="rm-head"><button type="button" class="rm-menu-btn" data-rm="menu" aria-label="選單">‹</button>'
      + '<div class="rm-title"><b>地產大亨</b><span>' + sub + '</span></div>'
      + '<div class="rm-voice rm-voice-slot"></div>'
      + '<span class="rm-count" data-rm-count></span>'
      + '<button type="button" class="rm-menu-btn" data-rm="menu" aria-label="選單">☰</button></header>'
      + playersHTML(v) + mapHTML(v) + pendingHTML(v) + sheetHTML(v)
      + '</div>';
  }
  /* ---------- 結算揭曉 ---------- */
  function finalHTML(v) {
    var rows = v.standings || [], shown = Math.min(S.revealStep, rows.length);
    var order = rows.slice().reverse(); // 從最後一名往上公佈，冠軍最後
    var list = order.slice(0, shown).map(function (r) {
      return '<div class="rm-final-row' + (r.rank === 1 ? ' rm-champ' : '') + '"><span class="rm-rank">第 ' + r.rank + ' 名</span>'
        + BR.avatarSVG(r.avatar, 44, r.name) + '<span class="rm-final-mid"><b>' + BR.esc(r.name) + (r.seat === N.me ? '（你）' : '') + (r.bankrupt ? '・破產' : '') + '</b>'
        + '<small>現金 ' + money(r.cash) + '・地產 ' + money(r.assets) + (N.v.bankEnabled && (r.deposit || 0) ? '・存款 ' + money(r.deposit) : '') + (N.v.bankEnabled && (r.loan || 0) ? '・貸款扣 ' + money(r.loan) : '') + '</small></span>'
        + '<b class="rm-final-total">' + money(r.total) + '</b></div>';
    }).join('');
    var done = shown >= rows.length;
    return '<div class="rm-final"><h2>' + (done ? '🏆 ' + BR.esc(rows[0].name) + ' 贏了！' : '結算揭曉') + '</h2>'
      + '<p class="rm-note">現金＋地產，總資產最高的人贏（本局初始資金 ' + money(v.startCash || N.startCash) + '）</p>' + list
      + (!done ? '<button type="button" class="rm-bigbtn rm-buy" data-rm="reveal-next">公佈下一位</button>'
          + '<button type="button" class="rm-cancel" data-rm="reveal-all">全部公開</button>'
        : '<div class="rm-final-btns">'
          + (N.mode === 'solo' || NET.boss() ? '<button type="button" class="rm-again" data-rm="again">再來一局</button>'
              : '<p class="rm-note">等房主開下一局…</p>')
          + '<button type="button" class="rm-home" data-rm="hall">回大廳</button></div>'
          + (N.mode !== 'solo' ? '<div class="rm-final-sub"><button type="button" data-rm="invite">🤖 邀請 Muse</button>'
              + '<button type="button" data-rm="chat">聊天</button></div><div class="st-voice rm-voice-slot"></div>' : ''))
      + '</div>';
  }

  /* ---------- 事件動畫與大字提示 ---------- */
  function drawReason(r) { return { start: '開局', passStart: '經過起點', chanceTile: '停在機會格', chance: '機會事件', fortune: '福神附身' }[r] || '抽卡'; }
  function evText(ev) {
    var v = N.v, who = ev.seat !== undefined ? pname(ev.seat) : '';
    switch (ev.type) {
      case 'dice': return who + '擲出 ' + ev.dice.join('＋') + (ev.dice.length > 1 ? '＝' + ev.steps : '') + ' 步' + (ev.doubles ? '，同點再擲一次！' : '');
      case 'move': return '';
      case 'land': return who + '停在「' + ev.name + '」';
      case 'buy': return who + '買下「' + ev.name + '」' + money(ev.price);
      case 'decline': return who + (ev.kind === 'shop' ? '離開卡片商店' : ev.kind === 'buy' ? '不買這塊地' : ev.kind === 'bankLoan' ? '不貸款' : ev.kind === 'bankRepay' ? '先不還貸款' : '先不蓋房');
      case 'bankLoan': return who + '向銀行貸款 ' + money(ev.amount) + '（結算扣 ' + money(ev.due) + '）';
      case 'bankRepay': return who + '還清貸款 ' + money(ev.amount);
      case 'bankDeposit': return who + '存入銀行 ' + money(ev.amount) + '（存款共 ' + money(ev.deposit) + '）';
      case 'bankWithdraw': return who + (ev.auto ? '現金不夠，自動領存款 ' : '從銀行領出 ') + money(ev.amount) + '（存款剩 ' + money(ev.deposit) + '）';
      case 'bankInterest': return who + '存款利息 +' + money(ev.amount) + '（存款共 ' + money(ev.deposit) + '）';
      case 'bankNone': return who + '經過銀行，不存不領';
      case 'bankPass': return who + '經過銀行';
      case 'build': return who + '在「' + ev.name + '」蓋成' + BUILD_NAME[ev.level] + (ev.cost ? '（' + money(ev.cost) + '）' : '（免費）');
      case 'buildFail': return '衰神作怪，' + who + '蓋房失敗，錢照扣！';
      case 'rent': return who + '付過路費 ' + money(ev.amount) + ' 給 ' + pname(ev.owner) + (ev.district ? '（集滿一區，雙倍！）' : '');
      case 'rentFree': return who + (ev.reason === 'wealth' ? '有財神，免付過路費' : '用了免費卡，免付過路費');
      case 'rentSealed': return '這塊地被查封，' + who + '不用付過路費';
      case 'passStart': return ev.amount ? who + '經過起點，領 ' + money(ev.amount) + (ev.god === 'wealth' ? '（財神雙倍）' : '') : who + '經過起點，窮神附身沒領錢';
      case 'cardDraw': return who + '抽了一張卡（' + drawReason(ev.reason) + '）';
      case 'cardFull': return who + '手牌滿了，抽不到卡（' + drawReason(ev.reason) + '）';
      case 'cardDiscard': return who + '丟棄了「' + E.CARD_NAMES[ev.card] + '」';
      case 'cardUse': return who + '用了「' + E.CARD_NAMES[ev.card] + '」';
      case 'shopBuy': return who + '在商店買了「' + E.CARD_NAMES[ev.card] + '」' + money(ev.amount);
      case 'shopSell': return who + '在商店賣了「' + E.CARD_NAMES[ev.card] + '」，拿回 ' + money(ev.amount);
      case 'missile': return '飛彈打中「' + ev.name + '」！' + (ev.levelBefore ? '建築夷為平地' : '空地被炸') + ((ev.victims || []).length ? '，' + ev.victims.map(function (i) { return pname(i); }).join('、') + '送醫院住院 1 回合' : '');
      case 'stay': return who + '原地停留一回合，不擲骰、腳下格不觸發';
      case 'chance': return who + '抽到機會：' + (CHANCE_TEXT[ev.id] || '');
      case 'fate': return who + '抽到命運：' + (FATE_TEXT[ev.id] || '');
      case 'fateToChance': return '福神保佑，命運變機會！';
      case 'jail':
        if (ev.reason === 'trap') return (ev.by !== null && ev.by !== undefined ? pname(ev.by) + '用陷害卡，' : '') + who + '被警車抓進監獄！關 2 回合';
        if (ev.reason === 'threeDoubles') return who + '連擲三次同點，被警車抓進監獄！關 2 回合';
        if (ev.reason === 'fate') return who + '被警察抓進監獄！關 2 回合';
        return who + '進監獄了！關 2 回合';
      case 'hospital': return who + '住院了！';
      case 'serveJail': return who + '服刑一回合' + (ev.left ? '，還剩 ' + ev.left + ' 回合' : '，出獄了');
      case 'serveHospital': return who + '出院了，付醫藥費 ' + money(ev.fee);
      case 'pardon': return who + '用免罪卡出來了';
      case 'god': return E.GOD_NAMES[ev.god] + '附身' + who + '（5 回合）';
      case 'godAppear': return E.GOD_NAMES[ev.god] + '出現在地圖上了';
      case 'godLeave': return E.GOD_NAMES[ev.god] + '離開' + who + '了';
      case 'godSteal': return who + '搶走了 ' + pname(ev.from) + ' 的' + E.GOD_NAMES[ev.god] + '！';
      case 'loseCards': return who + '遺失 ' + ev.count + ' 張卡';
      case 'bankrupt': return '💸 ' + who + '破產了！地產歸銀行';
      case 'roadblock': return who + '放了路障';
      case 'roadblockHit': return who + (ev.owner === ev.seat ? '被自己放的路障擋下，停下來了！' : '撞到路障，停下來了！');
      case 'turtle': return who + '對 ' + pname(ev.target) + ' 用了烏龜卡，連續 3 回合只能走 1 步';
      case 'turtleMove': return '烏龜卡生效，' + who + '這回合只能走 1 步' + (ev.left > 0 ? '（還剩 ' + ev.left + ' 回合）' : '（烏龜結束）');
      case 'demolish': return '「' + ev.name + '」被拆到' + BUILD_NAME[ev.level];
      case 'deed': return who + '強買了「' + ev.name + '」' + (ev.level ? '（含' + BUILD_NAME[ev.level] + '）' : '') + '，付 ' + pname(ev.from) + ' ' + money(ev.price) + (ev.buildingPrice ? '（地價 ' + money(ev.landPrice) + '＋房子 ' + money(ev.buildingPrice) + '）' : '');
      case 'seal': return '「' + ev.name + '」被查封 3 回合';
      case 'equalize': return '均富卡！全場現金平均 ' + money(ev.each);
      case 'steal': return who + '搶了 ' + pname(ev.target) + ' 一張卡';
      case 'sellHouse': return who + '賣掉「' + ev.name + '」一級房，拿回 ' + money(ev.amount);
      case 'sellLand': return who + '賣掉「' + ev.name + '」，拿回 ' + money(ev.amount);
      case 'cantAfford': return who + '錢不夠，買不起「' + (v && v.tiles[ev.tile] ? v.tiles[ev.tile].name : '') + '」';
      case 'extraRoll': return who + '可以再擲一次！';
      case 'threeDoubles': return who + '連擲三次同點，進監獄！';
      case 'inflation': return '物價上漲！指數變 ' + ev.index + '，過路費、地價、蓋房費都漲一成';
      case 'over': return '比賽結束！';
      default: return '';
    }
  }
  function clearAnim() {
    S.animTimers.forEach(clearTimeout); S.animTimers = [];
    if (S.opening) S.opening.timers.forEach(clearTimeout);
    S.cardFxTimers.forEach(clearTimeout); S.cardFxTimers = [];
    S.anim = null; S.police = null; S.ambulance = null; S.opening = null; S.animQueue = []; S.diceShown = null; S.evCard = null; S.cardFx = null;
  }
  function showToast(html, ms) {
    S.toast = html; clearTimeout(S.toastTimer);
    S.toastTimer = setTimeout(function () { S.toast = null; draw(true); }, ms || 2600);
  }
  function later(fn, ms) { S.animTimers.push(setTimeout(fn, ms)); }
  /* 事件卡：全桌看得到，圖＋大字。land 事件併入下一張卡當標題脈絡 */
  function evCardOf(ev, landName) {
    var who = ev.seat !== undefined ? pname(ev.seat) : '';
    var img = null, icon = '📣', title = '', ms = 1200; // 事件卡停留（加速版，原1700，仍看得清）
    var tile = ev.tile !== undefined && N.v ? N.v.tiles[ev.tile] : null;
    switch (ev.type) {
      case 'chance': icon = '🎉'; title = '機會'; break;
      case 'fate': icon = '😱'; title = '命運'; break;
      case 'fateToChance': img = asset('god_fortune'); title = '福神保佑'; break;
      case 'rent': case 'rentFree': case 'rentSealed':
        img = asset(BUILD_IMG[tile ? tile.level : 1] || 'b_house'); title = '停在「' + (landName || (tile && tile.name) || '') + '」'; break;
      case 'buy': img = asset('b_shop'); title = ev.build ? '買地＋蓋房' : '買地'; break;
      case 'build': img = asset(BUILD_IMG[ev.level] || 'b_house'); title = ev.reason === 'landGod' ? '土地公蓋房' : '蓋房子'; break;
      case 'buildFail': img = asset('god_unlucky'); title = '蓋房失敗'; break;
      case 'decline': icon = '🙅'; title = '不買／不蓋'; ms = 900; break;
      case 'cantAfford': icon = '💸'; title = '錢不夠'; break;
      case 'jail': case 'threeDoubles': img = ev.reason === 'trap' ? asset('card_trap') : asset('b_prison'); title = ev.reason === 'trap' ? '陷害卡・進監獄' : '進監獄'; break;
      case 'hospital': img = asset('b_hospital'); title = '進醫院'; break;
      case 'serveJail': img = asset('b_prison'); title = '監獄'; ms = 1000; break;
      case 'serveHospital': img = asset('b_hospital'); title = '出院'; ms = 1000; break;
            case 'pardon': img = asset('card_pardon'); title = '免罪卡'; break;
      case 'god': case 'godSteal': case 'godAppear': img = asset('god_' + ev.god); title = E.GOD_NAMES[ev.god] + (ev.type === 'godAppear' ? '出現' : '附身'); break;
      case 'godLeave': img = asset('god_' + ev.god); title = E.GOD_NAMES[ev.god] + '離開'; ms = 1000; break;
      case 'cardDraw': icon = '🃏'; title = who + '抽卡片・' + drawReason(ev.reason); ms = 1000; break;
      case 'cardFull': icon = '🃏'; title = who + '手牌滿了・' + drawReason(ev.reason); ms = 1000; break;
      case 'cardDiscard': img = asset('card_' + ev.card); title = who + '丟棄卡片'; ms = 900; break;
      case 'cardUse': img = hasAsset('card_' + ev.card) ? asset('card_' + ev.card) : null; icon = CARD_FX_ICON[ev.card] || '🃏'; title = E.CARD_NAMES[ev.card]; break;
      case 'shopBuy': case 'shopSell': icon = '🛒'; title = '卡片商店'; ms = 1000; break;
      case 'missile': icon = '🚀'; title = '飛彈卡'; break;
      case 'stay': img = asset('card_stay'); title = '停留卡'; break;
      case 'passStart': icon = '🏁'; title = '經過起點'; ms = 1100; break;
      case 'bankLoan': case 'bankRepay': case 'bankDeposit': case 'bankWithdraw': case 'bankInterest': case 'bankNone':
        img = asset('b_bank'); title = '銀行'; ms = ev.type === 'bankNone' ? 800 : 1200; break;
      case 'bankrupt': icon = '💸'; title = '破產'; ms = 1600; break;
      case 'roadblockHit': img = asset('card_roadblock'); title = '撞到路障'; break;
      case 'roadblock': img = asset('card_roadblock'); title = '路障'; ms = 950; break;
      case 'turtle': case 'turtleMove': img = asset('card_turtle'); title = '烏龜卡'; break;
      case 'demolish': img = asset('card_demolish'); title = '拆屋'; break;
      case 'deed': img = asset('card_deed'); title = '購地卡'; break;
      case 'seal': img = asset('card_seal'); title = '查封'; break;
      case 'equalize': img = asset('card_equalize'); title = '均富卡'; break;
      case 'steal': img = asset('card_steal'); title = '搶奪卡'; break;
      case 'loseCards': icon = '🃏'; title = '遺失卡片'; break;
      case 'sellHouse': case 'sellLand': icon = '🏠'; title = '賣產籌錢'; break;
      case 'extraRoll': icon = '🎲'; title = '再擲一次'; ms = 1000; break;
      case 'land': icon = '📍'; title = '停在「' + ev.name + '」'; ms = 900; break;
      case 'inflation': icon = '📈'; title = '物價上漲'; ms = 1600; break;
      case 'over': icon = '🏆'; title = '比賽結束'; ms = 1500; break;
      default: return null;
    }
    return { kind: ev.type, img: img, icon: icon, title: title, text: evText(ev), sub: landName && ev.type !== 'land' ? '停在「' + landName + '」' : '', ms: ms, ev: ev };
  }
  function sfxFor(ev) {
    return ev.type === 'over' ? 'victory' : ev.type === 'jail' || ev.type === 'threeDoubles' ? 'jail'
      : ev.type === 'god' || ev.type === 'godSteal' ? 'god' : ev.type === 'buy' || ev.type === 'bankLoan' ? 'buy'
      : ev.type === 'build' ? 'build' : ev.type === 'rent' ? 'toll'
      : ['cardUse', 'chance', 'fate', 'cardDraw', 'bankDeposit', 'bankWithdraw'].indexOf(ev.type) >= 0 ? 'card' : '';
  }
  /* 卡片特效舞台：cardUse＋效果事件合併成一次（大卡→拉近→格上動畫→回原圖），不再跳兩張事件卡 */
  function cardFxStage(useEv, fxEv) {
    var card = useEv.card, tile = null, label = '';
    var v = N.v;
    if (fxEv && fxEv.tile !== undefined && fxEv.tile !== null) tile = fxEv.tile;
    else if (useEv.tile !== undefined && useEv.tile !== null) tile = useEv.tile;
    if (card === 'roadblock' && fxEv) tile = fxEv.pos;
    if ((card === 'turtle' || card === 'steal') && v && v.players[useEv.target]) tile = v.players[useEv.target].pos;
    if (card === 'trap' && fxEv) tile = fxEv.from;
    if ((card === 'stay' || card === 'pardon' || card === 'sendgod') && v && v.players[useEv.seat]) tile = v.players[useEv.seat].pos;
    if (card === 'equalize' || card === 'dice') tile = null; // 無指定格：大卡後中央效果／接著擲骰移動
    if (fxEv && fxEv.name) label = fxEv.name;
    else if (tile !== null && v && v.tiles[tile]) label = v.tiles[tile].name;
    if (card === 'turtle') label = pname(useEv.target) + '・烏龜3回合';
    if (card === 'steal') label = '搶了' + pname(useEv.target) + '一張卡';
    return { kind: 'cardfx', card: card, seat: useEv.seat, tile: tile, label: label,
      text: fxEv ? evText(fxEv) : CARD_DESC[card], ev: fxEv || useEv, bigOnly: card === 'dice' };
  }
  /* 把一批事件排成舞台順序：擲骰 → 逐格走 → 停格事件卡（走的途中發生的事也等走完才講） */
  function buildStages(evs) {
    var stages = [], deferred = [], landName = '';
    var duringMove = { passStart: 1, cardDraw: 1, cardFull: 1, god: 1, godLeave: 1, roadblockHit: 1,
      bankDeposit: 1, bankWithdraw: 1, bankInterest: 1, loseCards: 1, gain: 1, pay: 1 };
    var FX_NEXT = { roadblock: 'roadblock', turtle: 'turtle', stay: 'stay', demolish: 'demolish', deed: 'deed',
      seal: 'seal', equalize: 'equalize', steal: 'steal', pardon: 'pardon', missile: 'missile' };
    function pushCard(ev) {
      if (ev.type === 'land') { landName = ev.name; return; }
      var c = evCardOf(ev, landName);
      if (c) stages.push({ kind: 'card', card: c });
      if (ev.type !== 'fateToChance') landName = '';
    }
    for (var idx = 0; idx < evs.length; idx++) {
      var ev = evs[idx];
      if (ev.type === 'cardUse') {
        var ni = idx + 1; while (evs[ni] && (evs[ni].type === 'gain' || evs[ni].type === 'pay')) ni++; // 購地付款事件夾在中間，跳過找效果事件
        var nxt = evs[ni];
        if (ev.card === 'trap' && nxt && nxt.type === 'jail') { // 大卡一次 → 警車抓人（照舊）→ 回原圖，不再跳監獄卡
          stages.push(cardFxStage(ev, nxt));
          stages.push({ kind: 'police', seat: nxt.seat, from: nxt.from, to: nxt.to, reason: nxt.reason, by: nxt.by, resetAfter: true });
          idx = ni;
        } else if (ev.card === 'sendgod' && nxt && (nxt.type === 'god' || nxt.type === 'godLeave')) {
          stages.push(cardFxStage(ev, nxt)); idx = ni;
          if (evs[idx + 1] && evs[idx + 1].type === 'loseCards') { pushCard(evs[idx + 1]); idx++; }
        } else if (FX_NEXT[ev.card] && nxt && nxt.type === FX_NEXT[ev.card]) {
          stages.push(cardFxStage(ev, nxt)); idx = ni;
          if (ev.card === 'missile') { // 爆炸後救護車開來把傷者載去醫院（多人同格一車載走），住院不另跳卡
            var victims = [];
            while (evs[idx + 1] && evs[idx + 1].type === 'hospital') { idx++; victims.push(evs[idx].seat); }
            if (victims.length) stages.push({ kind: 'ambulance', seats: victims, from: nxt.tile, reason: 'missile', resetAfter: true });
          }
        } else stages.push(cardFxStage(ev, null)); // 遙控骰子：大卡後接擲骰逐格走
      } else if (ev.type === 'rentFree' && ev.reason === 'freeCard') { // 觸發型免費卡同樣大卡特效
        stages.push(cardFxStage({ card: 'free', seat: ev.seat, tile: ev.tile }, ev));
      } else if (ev.type === 'threeDoubles' && evs[idx + 1] && evs[idx + 1].type === 'jail') {
        /* 併入監獄卡，不重複跳 */
      } else if (ev.type === 'hospital') { // 命運住院（車禍/重感冒）：救護車載走再跳住院卡
        stages.push({ kind: 'ambulance', seats: [ev.seat], from: ev.from !== undefined ? ev.from : (N.v ? N.v.players[ev.seat].pos : 0), reason: ev.reason });
        pushCard(ev);
      } else if (ev.type === 'jail' && ev.from !== undefined && (ev.reason === 'trap' || ev.from !== ev.to)) {
        stages.push({ kind: 'police', seat: ev.seat, from: ev.from, to: ev.to, reason: ev.reason, by: ev.by });
        pushCard(ev);
      } else if (ev.type === 'dice') stages.push({ kind: 'dice', seat: ev.seat, dice: ev.dice });
      else if (ev.type === 'move') {
        stages.push({ kind: 'move', seat: ev.seat, from: ev.from, path: ev.path || [], partial: !!ev.partial });
        deferred.forEach(pushCard); deferred = [];
      } else if (ev.type === 'bankPass' || ev.type === 'turn' || ev.type === 'start' || ev.type === 'extraRollStart') {
      } else if (duringMove[ev.type] && evs.slice(idx + 1).some(function (e) { return e.type === 'move'; })) {
        deferred.push(ev);
      } else if (ev.type !== 'gain' && ev.type !== 'pay') pushCard(ev);
    }
    deferred.forEach(pushCard);
    if (landName) { var c = evCardOf({ type: 'land', name: landName, seat: (evs.filter(function (e) { return e.type === 'land'; })[0] || {}).seat }, '');
      if (c) stages.push({ kind: 'card', card: c }); }
    return stages;
  }
  function followTargetPos() { // 跟隨目標＝現在輪到誰（移動中跟移動的那位）
    var v = N.v; if (!v) return 0;
    var seat = S.anim ? S.anim.seat : v.turn;
    S.map.followSeat = seat;
    return v.players[seat] ? v.players[seat].pos : 0;
  }
  function resetMapView() { // 回到目前鏡頭模式的基準畫面：固定＝全圖不動，跟隨＝拉近置中輪到的人
    if (S.map.mode === 'follow') { centerOn(followTargetPos(), FOLLOW_ZOOM, 0.38); return; }
    S.map.scale = 1; S.map.tx = 0; S.map.ty = 0; applyMap(true);
  }
  function setMapMode(mode) {
    S.map.mode = mode === 'follow' ? 'follow' : 'fixed';
    draw(true); resetMapView();
  }
  function playCardFx(st, done) {
    S.sheet = ''; sfx('card');
    var finished = false;
    function fxLater(fn, ms) { S.cardFxTimers.push(setTimeout(fn, ms)); }
    function finish() {
      if (finished) return; finished = true;
      S.cardFxTimers.forEach(clearTimeout); S.cardFxTimers = [];
      if (!st.bigOnly && st.card !== 'trap') { // 回到鏡頭模式基準的過渡期間按鈕繼續藏，回到位才恢復
        S.cardFx.phase = 'return'; draw(true); resetMapView();
        fxLater(function () { S.cardFx = null; draw(true); done(); }, 380);
      } else { S.cardFx = null; draw(true); done(); } // 陷害接警車（S.police 繼續藏）、遙控接擲骰
    }
    st.skip = finish;
    S.cardFx = { card: st.card, seat: st.seat, tile: st.tile, label: st.label, text: st.text, phase: 'big', skip: finish };
    draw(true);
    fxLater(function () { // 大卡約2秒後：拉近指定格一次＋格上動畫；陷害接警車、遙控接擲骰
      if (finished) return;
      if (st.bigOnly || st.card === 'trap') { finish(); return; }
      S.cardFx.phase = 'effect';
      var fxZoom = S.map.mode === 'follow' && st.tile !== null && st.tile !== undefined; // 固定鏡頭不拉近，畫面不動
      if (fxZoom) centerOn(st.tile, 2.2);
      sfx(st.card === 'demolish' ? 'build' : st.card === 'deed' || st.card === 'equalize' ? 'buy' : 'card');
      draw(true); if (fxZoom) centerOn(st.tile, 2.2);
      fxLater(finish, st.card === 'missile' ? 2300 : 1250); // 飛彈生圖動畫較長：掉下→爆炸→煙塵→廢墟
    }, 1900);
  }
  function runQueue() {
    if (S.anim || S.police || S.ambulance || S.diceShown || S.evCard || S.cardFx) return; // 正在播，佇列等著
    var st = S.animQueue.shift();
    if (!st) { draw(true); return; }
    if (!S.active) { S.animQueue = []; return; }
    if (st.kind === 'dice') {
      S.diceShown = st; sfx('dice'); draw(true);
      later(function () { S.diceShown = null; runQueue(); }, 750); // 骰子揭曉（原1150）
    } else if (st.kind === 'card') {
      S.evCard = st.card; var sn = sfxFor(st.card.ev); if (sn) sfx(sn);
      draw(true);
      later(function () { S.evCard = null; runQueue(); }, st.card.ms);
    } else if (st.kind === 'move') {
      playMove(st, runQueue);
    } else if (st.kind === 'cardfx') {
      playCardFx(st, runQueue);
    } else if (st.kind === 'police') {
      playPolice(st, function () { if (st.resetAfter) { resetMapView(); later(runQueue, 380); } else runQueue(); });
    } else if (st.kind === 'ambulance') {
      playAmbulance(st, function () { if (st.resetAfter) { resetMapView(); later(runQueue, 380); } else runQueue(); });
    }
  }
  function playMove(st, done) {
    var v = N.v; if (!v) { done(); return; }
    var coords = tileCoords(v), from = coords[st.from] || coords[0];
    S.anim = { seat: st.seat, x: from.x, y: from.y, flip: false };
    S.sheet = '';
    draw(true);
    var i = 0;
    function step() {
      if (!S.active || !S.anim) { S.anim = null; done(); return; }
      if (i >= st.path.length) { later(function () { S.anim = null; draw(true); done(); }, 100); return; }
      var c = coords[st.path[i]], prev = { x: S.anim.x, y: S.anim.y };
      var teleport = Math.hypot(c.x - prev.x, c.y - prev.y) > 0.34; // 直達101之類：淡出淡入，不飛越地圖
      S.anim.x = c.x; S.anim.y = c.y;
      if (Math.abs(c.x - prev.x) > 0.004) S.anim.flip = c.x < prev.x;
      i++;
      var el = $('rm-moving-pawn');
      if (el) {
        el.classList.toggle('rm-flip', S.anim.flip);
        if (teleport) {
          el.style.transition = 'opacity .18s';
          el.style.opacity = '0';
          later(function () {
            el.style.left = (c.x * 100) + '%'; el.style.top = (c.y * 100) + '%';
            el.style.opacity = '1'; sfx('step');
          }, 190);
        } else {
          el.classList.remove('rm-hop-anim'); void el.offsetWidth; el.classList.add('rm-hop-anim');
          el.style.left = (c.x * 100) + '%'; el.style.top = (c.y * 100) + '%';
          sfx('step');
        }
      }
      if (S.map.mode === 'follow') { S.map.scale = FOLLOW_ZOOM; centerOnTile(c, 0.38); } // 跟隨目標：鏡頭拉近跟著走的人逐格移動
      // 固定鏡頭：不管誰移動，地圖都不動
      later(step, teleport ? 340 : 280); // 逐格移動（原400/格）
    }
    later(step, 60);
  }
  /* 警車抓人：右邊開進來停在目標身上 → 抓進車 → 往左開走；之後棋子出現在監獄格、跳監獄卡 */
  function playPolice(st, done) {
    var v = N.v, w = wrapEl(); if (!v || !w) { done(); return; }
    var coords = tileCoords(v), c = coords[st.from] || coords[0];
    S.sheet = '';
    S.police = { seat: st.seat, from: st.from, to: st.to, phase: 'wait', x: w.clientWidth + 110, y: 80 };
    var panned = ensureVisible(c); // 目標不在畫面裡先平移（不縮放），警車才抓得到人
    draw(true);
    later(function () {
      if (!S.active || !S.police) { S.police = null; done(); return; }
      var ww = wrapEl(); if (!ww) { S.police = null; done(); return; }
      var tx = S.map.tx + c.x * ww.clientWidth * S.map.scale, ty = S.map.ty + c.y * ww.clientHeight * S.map.scale;
      S.police.targetX = Math.max(74, Math.min(ww.clientWidth - 74, tx + 6));
      S.police.y = Math.max(64, Math.min(ww.clientHeight - 34, ty + 16));
      S.police.x = ww.clientWidth + 110; S.police.phase = 'enter';
      draw(true);
      later(function () { // 右邊開進來，停在目標身上
        var el = $('rm-police-car'); if (!el || !S.police) return;
        S.police.x = S.police.targetX; el.style.left = S.police.x + 'px';
      }, 40);
      later(function () { // 抓進警車
        if (!S.police) return;
        S.police.phase = 'grab'; sfx('jail'); draw(true);
      }, 900);
      later(function () { // 往左開走，犯人在後座
        if (!S.police) return;
        S.police.phase = 'leave'; draw(true);
        later(function () {
          var el = $('rm-police-car'); if (!el || !S.police) return;
          S.police.x = -110; el.style.left = '-110px';
        }, 40);
      }, 1550);
      later(function () {
        S.police = null; draw(true); done(); // 棋子出現在監獄格，接著跳監獄事件卡
      }, 2450);
    }, panned ? 400 : 30);
  }
  /* 救護車載人：右邊開進來停在傷者身上 → 載上車 → 往左開走；之後棋子出現在中央醫院 */
  function playAmbulance(st, done) {
    var v = N.v, w = wrapEl(); if (!v || !w) { done(); return; }
    var coords = tileCoords(v), c = coords[st.from] || coords[0];
    S.sheet = '';
    S.ambulance = { seats: st.seats.slice(), from: st.from, phase: 'wait', x: w.clientWidth + 110, y: 80 };
    var panned = ensureVisible(c);
    draw(true);
    later(function () {
      if (!S.active || !S.ambulance) { S.ambulance = null; done(); return; }
      var ww = wrapEl(); if (!ww) { S.ambulance = null; done(); return; }
      var tx = S.map.tx + c.x * ww.clientWidth * S.map.scale, ty = S.map.ty + c.y * ww.clientHeight * S.map.scale;
      S.ambulance.targetX = Math.max(74, Math.min(ww.clientWidth - 74, tx + 6));
      S.ambulance.y = Math.max(64, Math.min(ww.clientHeight - 34, ty + 16));
      S.ambulance.x = ww.clientWidth + 110; S.ambulance.phase = 'enter';
      draw(true);
      later(function () {
        var el = $('rm-ambulance-car'); if (!el || !S.ambulance) return;
        S.ambulance.x = S.ambulance.targetX; el.style.left = S.ambulance.x + 'px';
      }, 40);
      later(function () { // 載上救護車
        if (!S.ambulance) return;
        S.ambulance.phase = 'grab'; draw(true);
      }, 900);
      later(function () { // 往左開走送醫院，傷者在車上
        if (!S.ambulance) return;
        S.ambulance.phase = 'leave'; draw(true);
        later(function () {
          var el = $('rm-ambulance-car'); if (!el || !S.ambulance) return;
          S.ambulance.x = -110; el.style.left = '-110px';
        }, 40);
      }, 1550);
      later(function () {
        S.ambulance = null; draw(true); done(); // 棋子出現在中央醫院
      }, 2450);
    }, panned ? 400 : 30);
  }
  function checkEvents() {
    var v = N.v; if (!v || !v.log || !v.log.length) return;
    var maxSeq = v.log[v.log.length - 1].seq;
    if (S.lastSeq === null) { S.lastSeq = maxSeq; return; } // 進房／重連不重播舊事件
    var evs = v.log.filter(function (e) { return e.seq > S.lastSeq; });
    if (!evs.length) return;
    S.lastSeq = maxSeq;
    if (!S.active) return;
    S.animQueue = S.animQueue.concat(buildStages(evs));
    runQueue();
  }
  /* ---------- 地圖 pan/zoom ---------- */
  function mapEl() { return $('rm-map'); }
  function wrapEl() { return $('rm-mapwrap'); }
  /* scale 是絕對倍率。地圖框本身直向長方形滿屏，scale=1 就是全圖剛好滿屏（一屏看完整圈）；
     放大才需要拖拉，縮小不低於全圖。 */
  function fitScale(w) { return 1; }
  function coverScale(w) { return 1; }
  function applyMap(smooth) {
    var m = mapEl(), w = wrapEl(); if (!m || !w) return;
    if (!S.map.scale) { S.map.scale = 1; S.map.tx = 0; S.map.ty = 0; }
    S.map.scale = Math.max(fitScale(w), Math.min(3.2, S.map.scale));
    var scale = S.map.scale, scaledW = w.clientWidth * scale, scaledH = w.clientHeight * scale;
    /* 拖曳邊界放寬：任一倍率兩軸都能拖（舊版 scaled<=框寬時 tx 強制置中、橫向拖不動像卡住），
       允許超出邊界 12% 框寬，放開停在原地不回彈；固定鏡頭鈕負責回正全圖 */
    var clampAxis = function (t, view, scaled) {
      /* 跟隨目標要能把邊邊的格子置中，放寬到半個畫面；固定/手動拖曳維持 12% 不拖太遠 */
      var lo = Math.min(0, view - scaled), hi = Math.max(0, view - scaled), pad = view * (S.map.mode === 'follow' ? 0.5 : 0.12);
      return Math.max(lo - pad, Math.min(hi + pad, t));
    };
    S.map.tx = clampAxis(S.map.tx, w.clientWidth, scaledW);
    S.map.ty = clampAxis(S.map.ty, w.clientHeight, scaledH);
    m.style.width = w.clientWidth + 'px'; m.style.height = w.clientHeight + 'px';
    w.classList.toggle('rm-zoomed', scale > 1.05);
    if (S.drag) w.classList.add('rm-dragging'); // 手勢中重繪也不播縮放動畫，跟手不黏
    m.style.transition = smooth && !S.drag ? '' : 'none';
    if (smooth) void m.offsetWidth;
    m.style.transform = 'translate(' + S.map.tx + 'px,' + S.map.ty + 'px) scale(' + scale + ')';
    if (N.v) {
      var lv = 'rm-z-' + labelLevel(N.v);
      if (!w.classList.contains(lv)) { w.classList.remove('rm-z-far', 'rm-z-mid', 'rm-z-near'); w.classList.add(lv); }
    }
    /* 全圖滿屏不需要小地圖；鏡頭靠行動按鈕組裡固定/跟隨切換 */
  }
  function centerOnTile(c, focusY) { // focusY：目標放在畫面高度的比例（跟隨時放上半部，不被中間操作鈕擋住）
    var w = wrapEl(); if (!w || !c) return;
    if (!S.map.scale) S.map.scale = 1;
    S.map.tx = w.clientWidth / 2 - c.x * w.clientWidth * S.map.scale;
    S.map.ty = w.clientHeight * (focusY || 0.5) - c.y * w.clientHeight * S.map.scale;
    applyMap(true);
  }
  /* 鏡頭穩定：移動不跟隨置中、不縮放；棋子走出可見範圍才平滑平移一點點，倍率不變 */
  function ensureVisible(c) {
    if (S.map.mode !== 'follow') return false; // 固定鏡頭：自動鏡頭一律不動
    var w = wrapEl(); if (!w || !c || !S.map.scale) return;
    var margin = 56;
    var x = S.map.tx + c.x * w.clientWidth * S.map.scale, y = S.map.ty + c.y * w.clientHeight * S.map.scale, moved = false;
    if (x < margin) { S.map.tx += margin - x; moved = true; }
    else if (x > w.clientWidth - margin) { S.map.tx -= x - (w.clientWidth - margin); moved = true; }
    if (y < margin) { S.map.ty += margin - y; moved = true; }
    else if (y > w.clientHeight - margin) { S.map.ty -= y - (w.clientHeight - margin); moved = true; }
    if (moved) applyMap(true);
    return moved;
  }
  function centerOn(tileIdx, zoom, focusY) {
    var v = N.v, w = wrapEl(); if (!v || !w) return;
    if (zoom) S.map.scale = zoom;
    centerOnTile(tileCoords(v)[tileIdx], focusY);
  }
  function zoomBy(f, cx, cy, smooth) {
    var w = wrapEl(); if (!w) return;
    if (!S.map.scale) S.map.scale = 1;
    var old = S.map.scale, next = Math.max(fitScale(w), Math.min(3.2, old * f));
    cx = cx === undefined ? w.clientWidth / 2 : cx; cy = cy === undefined ? w.clientHeight / 2 : cy;
    S.map.tx = cx - (cx - S.map.tx) * next / old;
    S.map.ty = cy - (cy - S.map.ty) * next / old;
    S.map.scale = next; applyMap(smooth !== false);
  }
  /* ---------- 畫面主繪 ---------- */
  function voiceHome() { var bar = $('voice-bar-richman'), home = $('rm-voice-home'); if (bar && home) home.appendChild(bar); }
  function draw(force) {
    if (!S.active) return;
    if (S.drag) { S.drawPending = true; return; } // 手勢中不重建 DOM：重繪會殺掉 pointer capture、縮放拖曳就斷掉；放開後補畫
    var v = N.v, root = $('rm-root'); if (!root) return;
    if (S.pick && (!v || v.turn !== N.me || v.phase === 'over' || N.phase !== 'playing')) S.pick = null; // 換人/結束自動取消選目標
    voiceHome();
    if (!v || !N.mode || N.phase === 'room') { root.innerHTML = '<div class="rm-empty">🏙️ 地產大亨</div>'; return; }
    if (v.phase === 'over' && !S.anim && !S.police && !S.ambulance && !S.diceShown && !S.evCard && !S.cardFx && !S.animQueue.length) root.innerHTML = finalHTML(v);
    else root.innerHTML = appHTML(v);
    applyMap();
    if (S.map.mode === 'follow' && v.phase !== 'over' && !S.anim && !S.cardFx && !S.police && !S.ambulance && S.map.followSeat !== v.turn) {
      centerOn(followTargetPos(), FOLLOW_ZOOM, 0.38); // 換人了：鏡頭移到新目標身上
    }
    if (v.pending && myTurn()) { // 買地/銀行選單出現時地圖變矮，置中該格不被擋
      var pk = v.pending.kind + '@' + v.pending.tile + '/' + v.ply;
      if (S.pendingCenter !== pk) { S.pendingCenter = pk; ensureVisible(tileCoords(v)[v.pending.tile]); }
    } else if (!v.pending) S.pendingCenter = '';
    if (!S.panel) {
      var slot = root.querySelector('.rm-voice-slot'), bar = $('voice-bar-richman');
      if (slot && bar) slot.appendChild(bar);
    }
    if (BR.updateVoiceUI) BR.updateVoiceUI();
    tickText(); bgmSync();
  }
  function tickText() {
    if (!S.active) return;
    var t = Math.ceil(NET.left() / 1000);
    var humanTurn = N.v && N.who[N.v.turn] && !N.who[N.v.turn].ai && !NET.off(N.v.turn);
    var on = t > 0 && N.phase === 'playing' && N.turnSecs > 0 && N.mode !== 'solo' && humanTurn; /* 只在真人倒數時顯示，電腦思考不算倒數 */
    document.querySelectorAll('#richman [data-rm-count]').forEach(function (el) {
      el.textContent = on ? t : '';
      el.classList.toggle('low', on && t <= 10);
    });
    var w = $('rm-wait-main');
    if (w && N.v) w.textContent = waitText(N.v);
  }

  /* ---------- 面板（照 camel.js 模式） ---------- */
  function showPanel(html) {
    voiceHome();
    /* 同一頁重畫（設定頁按選項、自選卡＋／−、房間設定同步）保留捲動位置，
       不然 innerHTML 重建 .st-card 會跳回最上面，連按多張要一直拉下來。
       換頁（S.page 不同）照舊從最上面開始。 */
    var oldCard = $('rm-panel').querySelector('.st-card');
    var keepScroll = S.panel && S.panelPage === S.page && oldCard ? oldCard.scrollTop : 0;
    $('rm-panel').innerHTML = '<div class="st-card">' + html + '</div>';
    var slot = $('rm-panel').querySelector('.st-voice');
    if (slot) slot.appendChild($('voice-bar-richman'));
    $('rm-panel').classList.remove('hidden'); S.panel = true; S.panelPage = S.page;
    if (keepScroll) { var card = $('rm-panel').querySelector('.st-card'); if (card) card.scrollTop = keepScroll; }
    if (BR.updateVoiceUI) BR.updateVoiceUI();
  }
  function hidePanel() { voiceHome(); $('rm-panel').classList.add('hidden'); S.panel = false; S.page = ''; S.panelPage = ''; draw(true); }
  function hidePanelQuiet() { voiceHome(); $('rm-panel').classList.add('hidden'); S.panel = false; S.page = ''; S.panelPage = ''; }
  function choices(kind, now, list) {
    return '<div class="st-choices rm-c' + list.length + '">' + list.map(function (o) {
      return '<button data-rm="' + kind + '" data-v="' + o[0] + '" aria-pressed="'
        + (String(now) === String(o[0])) + '">' + o[1] + '</button>';
    }).join('') + '</div>';
  }
  function colorPickHTML(kind, now, taken) { // 代表色（全人數）：別人選過的不可選（灰掉標已選）
    taken = taken || [];
    return '<b>我的代表色</b><div class="rm-colorpick">' + E.PLAYER_COLORS.map(function (c) {
      var used = taken.indexOf(c.id) >= 0;
      return '<button type="button" data-rm="' + kind + '-color" data-v="' + c.id + '" aria-pressed="' + (now === c.id) + '"'
        + (used ? ' disabled' : '') + '><i style="background:' + c.hex + '"></i>' + c.name + (used ? '<small>已選</small>' : now === c.id ? '<small>✓</small>' : '') + '</button>';
    }).join('') + '</div><small class="rm-cfgnote">棋子、名牌、買下的地整格都用這個顏色</small>';
  }
  function startCardsHTML(cfg, kind) {
    var list = E.normStartCards(cfg.startCards) || [], counts = {};
    list.forEach(function (c) { counts[c] = (counts[c] || 0) + 1; });
    return '<div class="rm-startcards"><div class="rm-startcards-head"><b>每人發這份（含電腦）</b><span>' + list.length + '／' + E.HAND_MAX + ' 張</span></div>'
      + '<div class="rm-startcards-grid">' + E.CARDS.map(function (c) {
          var n = counts[c] || 0;
          return '<div class="rm-startcard' + (n ? ' on' : '') + '">' + cardImg(c) + '<b>' + E.CARD_NAMES[c] + '</b>'
            + '<div><button type="button" data-rm="' + kind + '-startcard-minus" data-v="' + c + '" aria-label="少一張' + E.CARD_NAMES[c] + '"' + (n ? '' : ' disabled') + '>−</button>'
            + '<span>' + n + '</span>'
            + '<button type="button" data-rm="' + kind + '-startcard-plus" data-v="' + c + '" aria-label="多一張' + E.CARD_NAMES[c] + '"' + (list.length >= E.HAND_MAX ? ' disabled' : '') + '>＋</button></div></div>';
        }).join('') + '</div>'
      + '<small class="rm-cfgnote">點＋加張數、−減張數，總數最多 10 張；選 0 張＝開局不發卡。客人跟房主設定，每人同一份</small></div>';
  }
  function cfgHTML(cfg, kind) {
    return '<div class="rm-set"><b>人數（地圖大小）</b><small class="rm-cfgnote">2／3／4 人設定分開記，下次開同人數自動帶入上次設定</small>'
      + choices(kind + '-players', cfg.playerCount, [[2, '2 人小圖'], [3, '3 人中圖'], [4, '4 人大圖']])
      + colorPickHTML(kind, cfg.color || pref(cfg.playerCount).color, cfg.takenColors)
      + '<b>要不要銀行</b>' + (cfg.playerCount === 2 ? '<small class="rm-cfgnote">2 人沒有銀行（銀行格是土地，土地 12 塊）</small>'
        : choices(kind + '-bank', cfg.bankEnabled ? 1 : 0, [[1, '有銀行'], [0, '無銀行']])
          + '<small class="rm-cfgnote">機會只有一格。' + (cfg.playerCount === 3 ? '有銀行土地 19 塊、無銀行 20 塊' : '有銀行土地 27 塊、無銀行 28 塊') + '；無銀行時銀行格變土地、沒有貸款存款</small>')
      + '<b>要不要卡片商店</b>' + choices(kind + '-shop', cfg.shopEnabled === false ? 0 : 1, [[1, '有商店'], [0, '無商店']])
      + '<small class="rm-cfgnote">預設有商店，商店格換掉一塊土地；停在商店買賣卡片，賣出半價，價格跟物價漲</small>'
      + '<b>電腦進不進商店</b>' + choices(kind + '-aishop', cfg.aiShopEnabled === false ? 0 : 1, [[1, '電腦進商店'], [0, '電腦不進']])
      + '<small class="rm-cfgnote">預設進：簡單不買賣、普通賣重複卡、厲害會買賣；關掉全部電腦停在商店直接離開</small>'
      + '<b>開局帶哪些卡片</b>' + choices(kind + '-startmode', cfg.startCardsEnabled ? 1 : 0, [[0, '隨機 1 張'], [1, '自己選']])
      + (cfg.startCardsEnabled ? startCardsHTML(cfg, kind) : '<small class="rm-cfgnote">原玩法：開局每人隨機抽 1 張。切「自己選」可勾種類與張數</small>')
      + '<b>回合數</b>'
      + '<div class="rm-roundsrow"><input type="number" inputmode="numeric" min="' + E.ROUNDS_MIN + '" max="' + E.ROUNDS_MAX
      + '" step="1" value="' + (cfg.rounds === 0 ? E.defaultRounds(cfg.playerCount) : cfg.rounds) + '" data-rm-rounds="' + kind + '" aria-label="回合數"'
      + (cfg.rounds === 0 ? ' disabled' : '') + '><span>回合</span>'
      + '<button type="button" data-rm="' + kind + '-rounds-unlimited" aria-pressed="' + (cfg.rounds === 0) + '">不限回合</button>'
      + '<small>預設 2 人 30／3 人 60／4 人 90，可自己改 5～300 回合，清空回預設；不限回合就一直玩到只剩一人沒破產才結算</small></div>'
      + '<b>骰子</b>' + choices(kind + '-dice', cfg.diceCount, [[1, '🎲 1 顆'], [2, '🎲🎲 2 顆']])
      + '<small class="rm-cfgnote">預設 2 人 1 顆、3／4 人 2 顆；2 顆同點再擲一次</small>'
      + '<b>物價指數起始倍數</b>' + choices(kind + '-price', E.normPriceMult(cfg.priceMult), [[1, '1 倍'], [2, '2 倍'], [3, '3 倍']])
      + '<small class="rm-cfgnote">1 倍＝現在設定（指數 100 起）；倍數越高，地價房價過路費一開始就越貴，每 10 回合再漲一成</small>'
      + '<b>會出現的神明</b><div class="rm-godpick">' + E.GODS.map(function (t) {
          var on = E.normGodsEnabled(cfg.godsEnabled).indexOf(t) >= 0;
          return '<button type="button" data-rm="' + kind + '-god" data-v="' + t + '" aria-pressed="' + on + '" class="' + (on ? 'on' : 'off') + '">'
            + '<img src="' + asset('god_' + t) + '" alt="">' + E.GOD_NAMES[t] + (on ? '<i>✓</i>' : '') + '</button>';
        }).join('') + '</div>'
      + '<div class="rm-godall"><button type="button" data-rm="' + kind + '-gods-all">全選</button>'
      + '<button type="button" data-rm="' + kind + '-gods-none">全不選</button></div>'
      + '<small class="rm-cfgnote">沒勾的神明不會出現，請神送神卡、機會、命運也不會請到</small>'
      + '<b>每回合時間</b>' + choices(kind + '-secs', cfg.turnSecs, [[30, '30 秒'], [60, '60 秒'], [0, '不限時']])
      + '<b>初始資金（每人）</b>'
      + '<div class="rm-cashrow"><span>$</span><input type="number" inputmode="numeric" min="' + E.START_CASH_MIN + '" max="' + E.START_CASH_MAX
      + '" step="1000" value="' + cfg.startCash + '" data-rm-cash="' + kind + '" aria-label="初始資金">'
      + '<small>預設 2 人 $15,000／3 人 $30,000／4 人 $45,000，可改 $5,000～$200,000，清空回預設</small></div>'
      + '<b>電腦厲害</b>' + choices(kind + '-level', cfg.level, [[1, '簡單'], [2, '普通'], [3, '厲害']])
      + '<b>我的衣服</b><div class="rm-bodyrow">' + Object.keys(BODIES).map(function (b) {
          return '<button type="button" data-rm="' + kind + '-body" data-v="' + b + '" aria-pressed="' + (cfg.body === b) + '">'
            + '<img src="' + asset('body_' + b) + '" alt="">' + BODIES[b] + '</button>';
        }).join('') + '</div></div>';
  }
  var SUB = '<div class="st-sub"><button data-rm="help">玩法說明</button><button data-rm="board">排行榜</button></div>'
    + '<div class="st-sub"><button data-rm="avatar">換人物</button><button data-rm="hall">回大廳</button></div>';
  function showReady() {
    S.page = 'ready'; draw(true);
    showPanel('<h2>地產大亨</h2>'
      + (NET.saved() ? '<button class="btn btn-mint" data-rm="resume-net">▶ 回到剛剛的連線房間</button>' : '')
      + (NET.saved(true) ? '<button class="btn btn-blue" data-rm="resume">▶ 繼續上一局</button>' : '')
      + '<button class="btn btn-mint" data-rm="rooms">連線跟家人玩</button>'
      + '<button class="btn btn-pink" data-rm="setup">自己跟電腦玩</button>'
      + '<button class="btn btn-blue" data-rm="saves">💾 存檔／讀檔（最多 5 格）</button>' + SUB);
  }
  function showSetup() {
    S.page = 'setup';
    showPanel('<h2>跟電腦玩</h2>' + cfgHTML(pref(), 'pref')
      + '<button class="btn btn-pink" data-rm="solo">開始</button>'
      + '<div class="st-sub"><button data-rm="ready">返回</button></div>');
  }
  function help(back) {
    showPanel('<h2>玩法說明</h2><div class="st-help rm-help">'
      + '<p>在台北買地蓋房，<b>現金＋地產總資產最高的人贏</b>。人數決定地圖大小（2 人 16 格／3 人 24 格／4 人 32 格），人不夠電腦補到所選人數（2 人就是你＋1 電腦），每人初始資金預設 2 人 $15,000／3 人 $30,000／4 人 $45,000，開房時可以自己改（$5,000～$200,000）。回合數開房自己輸入，預設 2 人 30／3 人 60／4 人 90 回合（可改 5～300），回合到以現金＋資產排名；也可以選不限回合，一直玩到只剩一人沒破產才結算。</p>'
      + '<p>🎲 <b>擲骰子</b>走路（開房選 1 顆或 2 顆，預設 2 人 1 顆、3／4 人 2 顆；2 顆同點再擲一次、連三次同點進監獄），經過或停在起點領初始資金的 15%（預設 2 人 $2,250／3 人 $4,500／4 人 $6,750，起點格上看得到實際金額；財神雙倍、窮神不領）再抽一張卡，停在機會格也會先抽一張卡再抽機會事件。停在空地可以買，停在自己的地可以蓋房（透天厝→小店→大樓→旅館），停在別人的地付過路費（空地約地價一成半，房級越高越貴）。地底下同色小條＝同一區，集滿同一區的地，過路費雙倍。<b>物價指數每 10 回合漲一成</b>（畫面上方看得到），開房可選起始 1／2／3 倍，過路費、地價、蓋房費跟著漲，漲價時會跳公告。</p>'
      + '<p>🃏 <b>卡片</b>有 14 種：遙控骰子、路障、烏龜、停留、拆屋、購地、查封、免費、均富、搶奪、免罪、請神送神、陷害、飛彈。飛彈卡打任一格，格上的人送醫院 1 回合、建築夷為平地。<b>只能行動前（擲骰前）用，移動完自動換人不用按結束</b>（全人數）。停留卡行動前用，原地停留一回合直接結束、不擲骰、不觸發腳下格（站在別人地不重付租、自己地不蓋房）；烏龜回合不扣、神明回合照扣，例外是免費卡抵過路費、剛進監獄／醫院的免罪卡會跳出來問你要不要用。選目標直接點地圖上亮起來的格子或棋子，選到一半想取消按上方「取消」就好。用卡先跳中央大卡、再播效果（跟隨目標時會拉近指定格，固定鏡頭時畫面不動），特效期間中間按鈕自動隱藏不擋動畫（點畫面可跳過）。行動按鈕組裡「資產／歷程」下面有鏡頭模式二選一：「固定鏡頭」全圖固定不動，不管誰移動畫面都不會跑；「跟隨目標」鏡頭拉近約一倍，自動跟著現在輪到的人移動。手牌每張下面有「丟棄」，行動前可丟、不耗回合，手牌上限 10 張，滿手丟掉才能再抽新卡。抽卡來源：開局隨機 1 張（開房可改自己選種類與張數、每人同份最多 10 張，客人跟房主設定）、經過起點、停在機會格、福神附身每回合多 1 張，提示卡會寫明誰因什麼抽卡。<b>所有人的卡片都公開</b>，點上方玩家看得到他有哪些卡。購地卡只能買你站著的這塊別人的地（行動前自己點卡，不會自動跳出問），有房子付地價＋建築價值、房子保留歸買家；移動停別人地照付過路費，下一回合行動前還站在該地就可點卡買下。</p>'
      + '<p>✨ <b>神明</b>開房時逐個勾選會出現哪些（可全選／全不選，沒勾的不會出現，請神送神卡與機會命運也不會請到）。神明在地圖上，停在同一格才附身 5 回合（經過不附身）：財神免過路費、福神蓋房半價＋命運變機會、土地公走到有主的地自動免費蓋一級；窮神過起點沒錢、過路費雙倍，衰神蓋房一半機率失敗。停在別人同一格可以搶他的神明。</p>'
      + '<p>🚔 警察局進監獄 2 回合（不能保釋、一定要做滿，只有免罪卡能提早出來）；醫院由命運事件或飛彈卡觸發，救護車會把人載到地圖中央醫院、住院 1 回合，出院回原格，免罪卡可提早出院。特殊格：起點、機會（一格）、命運（一格）、警察局、卡片商店（開房可選要不要，預設有）；<b>銀行開房自己選要不要</b>（2 人沒有銀行，3／4 人預設無銀行），其他都是可買可蓋房的土地。停在商店可以買賣卡片（賣出半價，價格跟物價漲）；電腦進不進商店開房獨立開關（預設進：簡單不買賣、普通賣重複卡、厲害會買需要的卡賣爛卡；關掉全部電腦不買賣）。錢不夠會賣房賣地（有銀行時會先自動領存款），還是付不出就破產，地產歸銀行。</p>'
      + '<p>🏦 <b>銀行（開房選有銀行才有；2 人沒有）</b>：停下可貸款 $3,000（結算扣本金＋利息 $3,300，也可提前還）；經過銀行可存錢或領錢，存款每次過起點 +10% 利息，存款算入結算資產。</p>'
      + '<p>💾 <b>存檔／讀檔</b>：自己跟電腦玩最多存 5 格（選單裡、或進遊戲前畫面），存完整進度＋歷程記錄，覆蓋和刪除都會先確認；<b>連線局不能存檔／讀檔</b>（整局在房主那邊還有其他真人），連線中斷用「回到剛剛的連線房間」。📜 <b>歷程記錄</b>在地圖中間按鈕組（跟骰子、卡片、資產同一組，可一起拖曳，全人數），點開看每回合擲骰、買地蓋房、付租、抽卡用卡、神明、機會命運、監獄醫院、破產、物價上漲，最新在最上面。</p>'
      + '<p>👀 已開始的房間可以隨時進來觀戰，還能接管電腦的位置上場。地圖直向長方形滿屏、一屏看完整圈；<b>開局大家亂跑停在隨機一格再開始（點畫面可跳過）、骰子跟卡片直接在地圖中間整組可以拖到順手的位置，進遊戲前先選代表色、買下的地整格塗你的顏色</b>（全人數）；地圖也可以滑動、雙指縮放看大。</p></div>'
      + '<button class="btn btn-pink" data-rm="' + back + '">知道了</button>');
  }
  /* ---------- 存檔／讀檔（單人最多 5 格）＋歷程記錄 ---------- */
  function saveDateText(ts) {
    if (!ts) return '';
    var d = new Date(ts), p = function (n) { return (n < 10 ? '0' : '') + n; };
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function slotLine(s) {
    return saveDateText(s.savedAt) + '・' + s.playerCount + ' 人・第 ' + s.round + (s.rounds ? '／' + s.rounds : '') + ' 回合'
      + '・物價指數 ' + s.priceIndex + '<br>我的現金 ' + money(s.cash) + '・總資產 ' + money(s.total)
      + '<br><small>' + s.names.map(function (n) { return BR.esc(n); }).join('、') + '・輪到 ' + BR.esc(s.turnName) + '</small>';
  }
  function showSaves() {
    S.page = 'saves';
    var slots = NET.saveSlots(), online = N.mode === 'host' || N.mode === 'guest', can = NET.canSave();
    var confirm = S.saveConfirm;
    var html = '<h2>💾 存檔／讀檔</h2>'
      + '<p class="rm-save-note">自己跟電腦玩可以存最多 <b>5 格</b>，存在這台手機，歷程記錄也一起存。'
      + (online ? '<br><b>連線局不能存檔／讀檔</b>：整局在房主那邊、還有其他真人，存下來讀回去會跟大家脫節；連線中斷請用「回到剛剛的連線房間」。'
        : can ? '點「存到這格」存目前進度；讀檔會回到存的那一刻。'
        : '現在還沒在單人局裡，先讀舊存檔，或開一局自己跟電腦玩再存。') + '</p>';
    if (confirm) {
      var cs = slots[confirm.slot];
      html += '<div class="rm-save-confirm"><b>' + (confirm.action === 'save' ? '覆蓋存檔 ' + (confirm.slot + 1) + '？'
        : confirm.action === 'load' ? '讀取存檔 ' + (confirm.slot + 1) + '？' : '刪除存檔 ' + (confirm.slot + 1) + '？') + '</b>'
        + (cs ? '<p>' + slotLine(cs) + '</p>' : '')
        + '<p>' + (confirm.action === 'save' ? '舊的進度會被目前進度蓋掉，救不回來。'
          : confirm.action === 'load' ? (can ? '目前這一局沒存的進度會不見。' : '會從這個存檔開始玩。')
          : '刪掉就沒了，救不回來。') + '</p>'
        + '<button class="btn btn-pink" data-rm="save-confirm" data-v="' + confirm.slot + '">確定' + (confirm.action === 'save' ? '覆蓋' : confirm.action === 'load' ? '讀取' : '刪除') + '</button>'
        + '<div class="st-sub"><button data-rm="save-cancel">取消</button></div></div>';
    }
    html += slots.map(function (s, i) {
      return '<div class="rm-saveslot"><b>存檔 ' + (i + 1) + '</b>'
        + (s ? '<span>' + slotLine(s) + '</span>' : '<span class="rm-save-empty">（空的）</span>')
        + '<div class="rm-savebtns">'
        + (can ? '<button data-rm="save-slot" data-v="' + i + '">💾 存到這格</button>' : '')
        + (s && !online ? '<button data-rm="load-slot" data-v="' + i + '">▶ 讀這格</button>' : '')
        + (s ? '<button data-rm="delete-slot" data-v="' + i + '">🗑 刪除</button>' : '')
        + '</div></div>';
    }).join('')
      + '<div class="st-sub"><button data-rm="' + (N.phase === 'playing' || N.phase === 'over' ? 'menu' : 'ready') + '">返回</button></div>';
    showPanel(html);
  }
  function historyLines() {
    var v = N.v; if (!v || !v.log) return [];
    var round = 1, out = [];
    v.log.forEach(function (ev) {
      if (ev.type === 'turn' && ev.round) round = ev.round;
      if (ev.type === 'inflation' && ev.round) round = ev.round;
      var text = '';
      if (ev.type === 'start') text = '開局：' + (ev.positions ? '大家亂跑停在隨機一格' : '大家從起點出發') + '，' + roundsText(ev.rounds);
      else if (ev.type === 'turn') text = '輪到' + pname(ev.seat) + (ev.jail ? '（監獄剩 ' + ev.jail + ' 回合）' : ev.hospital ? '（住院）' : '');
      else if (ev.type === 'move') text = pname(ev.seat) + '走了 ' + ev.steps + ' 步，停在「' + (v.tiles[ev.to] ? v.tiles[ev.to].name : '') + '」' + (ev.blocked ? '（被路障擋下）' : '');
      else if (ev.type === 'gain' || ev.type === 'pay' || ev.type === 'bankPass' || ev.type === 'extraRollStart' || ev.type === 'land') text = '';
      else text = evText(ev);
      if (text) out.push({ round: round, text: text });
    });
    return out.reverse(); // 最新在最上面
  }
  function showHistory() {
    S.page = 'history';
    var lines = historyLines();
    showPanel('<h2>📜 歷程記錄</h2><p class="rm-save-note">最新在最上面，往下滑看更早的。電腦做了什麼、發生什麼事都在這裡。</p>'
      + '<div class="rm-history">' + (lines.length ? lines.map(function (l) {
          return '<div><small>第 ' + l.round + ' 回合</small><span>' + l.text + '</span></div>';
        }).join('') : '<p>還沒有記錄。</p>') + '</div>'
      + '<button class="btn btn-pink" data-rm="close">返回遊戲</button>');
  }
  function menu() {
    if (N.phase !== 'playing' && N.phase !== 'over') return;
    S.page = 'menu';
    var net = N.mode !== 'solo', play = N.me >= 0;
    showPanel('<h2>選單</h2>' + BR.hostLine(N)
      + '<button class="btn btn-pink" data-rm="close">繼續玩</button>'
      + '<button class="btn btn-blue" data-rm="saves">💾 存檔／讀檔' + (net ? '（連線局不能存）' : '（最多 5 格）') + '</button>'
      + '<button class="btn btn-mint" data-rm="chat">💬 聊天</button>'
      + '<button class="btn btn-mint" data-rm="invite"' + (net ? '' : ' disabled') + '>🤖 邀請 Muse'
      + (net ? '' : '（連線房間才能邀請）') + '</button>'
      + (NET.canAuto() ? '<button class="btn btn-mint" data-rm="auto">'
          + (NET.auto() ? '🤖 取消代打（換我玩）' : '🤖 開啟代打') + '</button>' : '')
      + (net ? '<div class="st-voice"></div>' : '')
      + '<div class="st-sub"><button data-rm="music">音樂：' + (BR.state.musicOn ? '開' : '關') + '</button>'
      + '<button data-rm="sfx">音效：' + (BR.state.sfxOn ? '開' : '關') + '</button></div>'
      + '<div class="st-sub"><button data-rm="help">玩法說明</button><button data-rm="board">排行榜</button></div>'
      + '<div class="st-sub"><button data-rm="avatar">換人物</button>'
      + (NET.isHost() && N.phase === 'playing' ? '<button data-rm="stop">結束這一局</button>' : '') + '</div>'
      + '<div class="st-sub"><button data-rm="hall">'
      + (!net ? '離開（下次可以繼續）' : NET.isHost() ? (BR.hasOthers(N) ? '離開（換別人當房主）' : '關閉房間')
          : play ? '離開（電腦代打）' : '離開房間') + '</button></div>');
  }
  function showRooms() {
    S.page = 'rooms'; var list = NET.rooms();
    showPanel('<h2>連線跟家人玩</h2><p>2～4 個人（總座位），人不夠電腦補到所選人數。已開始的房間可以進去觀戰、接管電腦。</p><div class="st-rooms">'
      + (list.length ? list.map(function (r) {
          return '<div><span><b>' + BR.esc(r.name) + '</b>' + r.humans + ' 人'
            + (r.specs ? '・觀戰 ' + r.specs : '') + '・' + (r.playing ? '正在玩' : '等人加入')
            + '<br><small>' + (r.playerCount || 4) + ' 人地圖・' + roundsText(r.rounds === undefined ? E.defaultRounds(r.playerCount || 4) : r.rounds) + '・' + (r.diceCount || E.defaultDiceCount(r.playerCount || 4)) + ' 顆骰子・初始資金 ' + money(r.startCash || E.defaultStartCash(r.playerCount || 4)) + '・' + priceText(r.priceMult) + '・' + godsText(r.godsEnabled) + '・' + bankText(r.bankEnabled, r.playerCount || 4) + '・' + shopText(r.shopEnabled) + '・' + aiShopText(r.aiShopEnabled) + '・' + startCardsText(r.startCardsEnabled, r.startCards) + '</small></span>'
            + '<button data-rm="join" data-room="' + BR.esc(r.roomId) + '">'
            + (r.playing ? '進去觀戰' : '加入') + '</button></div>';
        }).join('')
        : BR.linked() ? '<p>現在沒有房間，開一間等家人進來吧。<br>房主的手機要停在房間畫面、不要關螢幕，這裡才看得到。</p>'
          : '<p><b>連線中，等一下…</b><br>連上後房間會自己出現；等很久都沒有，請把遊戲關掉重開。</p>')
      + '</div><button class="btn btn-pink" data-rm="create">開新房間</button>'
      + '<div class="st-sub"><button data-rm="ready">返回</button></div>');
  }
  function onRooms() {
    var list = NET.rooms(), el = $('hall-richman-meta');
    if (el) el.textContent = list.length ? list.length + ' 間房間・可以加入' : '';
    if (!S.active || S.page !== 'rooms' || N.mode) return;
    var sig = JSON.stringify(list.map(function (r) { return [r.roomId, r.name, r.humans, r.specs, r.playing, r.playerCount, r.startCash, r.diceCount, r.rounds, r.priceMult, r.godsEnabled, r.bankEnabled, r.shopEnabled, r.aiShopEnabled, r.startCardsEnabled, r.startCards]; }).concat(BR.linked()));
    if (sig !== S.roomSig) { S.roomSig = sig; showRooms(); }
  }
  function seatsHTML() {
    var players = N.seats.filter(function (s) { return !s.spec; });
    var specs = N.seats.filter(function (s) { return s.spec; });
    return '<div class="st-seats rm-list">' + players.map(function (s) {
        var n = N.wins[s.id];
        return '<div class="' + (s.on ? '' : 'off') + '">'
          + (s.color ? '<i class="rm-seat-color" style="background:' + E.colorOf({ color: s.color }, 0).hex + '"></i>' : '')
          + BR.hostAvatar(BR.avatarSVG(s.avatar, 38, s.name), s.id === N.hostId)
          + '<span>' + BR.esc(s.name) + '</span><small>' + (!s.on ? '斷線' : '準備好了')
          + (n ? '・贏 ' + n + ' 局' : '') + '</small></div>';
      }).join('')
      + '<div><i>🤖</i><span>電腦</span><small>補到 ' + N.playerCount + ' 人（' + LV[N.level] + '）</small></div>'
      + specs.map(function (s) {
          return '<div class="' + (s.on ? '' : 'off') + '">' + BR.avatarSVG(s.avatar, 38, s.name)
            + '<span>' + BR.esc(s.name) + '</span><small>觀戰</small></div>';
        }).join('') + '</div>';
  }
  function showRoom() {
    if (BR.seatWatch) BR.seatWatch(N.seats);
    S.page = 'room'; draw(true);
    var host = NET.isHost();
    var cfg = { playerCount: N.playerCount, rounds: N.rounds, roundsCustom: N.roundsCustom, turnSecs: N.turnSecs, level: N.level, body: pref().body, startCash: N.startCash, diceCount: N.diceCount, priceMult: N.priceMult, godsEnabled: N.godsEnabled, bankEnabled: N.bankEnabled, shopEnabled: N.shopEnabled, aiShopEnabled: N.aiShopEnabled, startCardsEnabled: N.startCardsEnabled, startCards: N.startCards, color: pref(N.playerCount).color, takenColors: N.seats.filter(function (x) { return x.on && !x.spec && x.id !== BR.state.clientId; }).map(function (x) { return x.color; }) };
    showPanel('<h2>' + BR.esc(N.roomName) + '</h2>' + seatsHTML()
      + (host ? cfgHTML(cfg, 'room')
          + '<button class="btn btn-pink" data-rm="net-start">開始遊戲</button>' + BR.awakeHint()
        : '<p class="st-wait">' + (!N.joined ? '正在進房間…'
            : N.lost ? (BR.lostText ? BR.lostText(N.lost) : '連線中斷，正在重連…')
            : '等房主按開始（' + N.playerCount + ' 人地圖・' + N.diceCount + ' 顆骰子・初始資金 ' + money(N.startCash) + '・' + roundsText(N.rounds) + '・' + priceText(N.priceMult) + '・' + godsText(N.godsEnabled) + '・' + bankText(N.bankEnabled, N.playerCount) + '・' + shopText(N.shopEnabled) + '・' + aiShopText(N.aiShopEnabled) + '・' + startCardsText(N.startCardsEnabled, N.startCards) + '・每回合 '
              + (N.turnSecs ? N.turnSecs + ' 秒' : '不限時') + '）') + '</p>'
          + '<div class="rm-set">' + colorPickHTML('guest', pref(N.playerCount).color,
              N.seats.filter(function (x) { return x.on && !x.spec && x.id !== BR.state.clientId; }).map(function (x) { return x.color; })) + '</div>'
          + '<div class="rm-set"><b>我的衣服</b><div class="rm-bodyrow">' + Object.keys(BODIES).map(function (b) {
              return '<button type="button" data-rm="room-body" data-v="' + b + '" aria-pressed="' + (pref().body === b) + '">'
                + '<img src="' + asset('body_' + b) + '" alt="">' + BODIES[b] + '</button>';
            }).join('') + '</div></div>')
      + '<div class="st-voice"></div><div class="st-sub"><button data-rm="invite">🤖 邀請 Muse</button>'
      + '<button data-rm="help">玩法說明</button></div><div class="st-sub"><button data-rm="avatar">換人物</button>'
      + '<button data-rm="hall">離開房間</button></div>');
  }
  function inviteText() {
    var host = N.seats.filter(function (x) { return x.id === N.hostId; })[0];
    var hostName = host ? host.name : String(N.roomName || '').replace(/的房間$/, '');
    var pace = BR.invitePace ? BR.invitePace() : 'fast';
    return '請你進歡樂遊戲館陪玩，當一個玩家。\n'
      + '遊戲：地產大亨\n房主：' + hostName + '\n房間名稱：' + N.roomName + '\n'
      + '陪玩速度：' + (pace === 'serious' ? '🧠 認真' : '⚡ 快速') + '\n\n做法：\n'
      + '1. 第一次先把遊戲專案 clone 到你的 workspace：git clone https://github.com/blueair0825-dev/taiwan-mahjong-game（已經有了就 git pull 更新）。\n'
      + '2. 進 taiwan-mahjong-game/tools/muse-player，先 npm install（裝過可跳過），再背景啟動：node bot.js --game richman --room-name "' + N.roomName + '" --host-name "' + hostName + '" --pace ' + pace + ' --name "你自己的名字"。\n'
      + '3. 用同資料夾的 cmd.js 操作：node cmd.js wait 等輪到你，看 state 的現金、地產、位置、手牌與大家資產，自己決定擲骰（cmd roll）、買地／不買（cmd buy／cmd decline）、蓋房（cmd upgrade）、用卡片（cmd card <卡> [參數]）、結束回合（cmd end）。細節看 tools/muse-player/RICHMAN.md。\n'
      + '4. 每一步自己想。買地蓋房要留現金付過路費；集滿同一區過路費雙倍；神明附身效果看 state。所有人的卡片都公開，可以看大家手牌再決定。\n'
      + '5. 這次邀請只玩這一間房：房主離開、房間關閉，或這局結束房主不再開下一局，你就離開房間回大廳、結束小程式（node cmd.js leave，然後 quit），不要跟去其他房間，等下一次邀請再進來。房主關房或房間結束時小程式會自己退出，你把 state 裡的原因告訴我即可。\n'
      + '6. 同名房間有兩間時，小程式會驗房主、進最新開的那間；找不到房間它找滿 90 秒會停下來，你把原因告訴我，不要亂進別人的房。這段提示詞如果缺遊戲、房主或房間名稱，先問我重新複製，不要自己猜。';
  }
  function showInvite() {
    S.page = 'invite';
    showPanel('<h2>邀請 Muse</h2><p>複製下面這段，貼到你自己的 Muse 對話框，<br>它就會自己進來這間房陪玩。</p>'
      + (BR.paceHTML ? BR.paceHTML() : '')
      + '<textarea id="rm-invite-text" class="rm-invite-text" readonly aria-label="邀請 Muse 的提示詞" style="width:100%;min-height:150px"></textarea>'
      + '<p id="rm-invite-note"></p>'
      + '<button class="btn btn-pink" data-rm="copy-invite">複製提示詞</button>'
      + '<div class="st-sub"><button data-rm="invite-back">回到房間</button></div>');
    $('rm-invite-text').value = inviteText();
    if (BR.bindPace) BR.bindPace(function () { $('rm-invite-text').value = inviteText(); });
  }
  function copyInvite(b) {
    var ta = $('rm-invite-text'), note = $('rm-invite-note'), text = ta.value;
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

  /* ---------- NET 變化 ---------- */
  function onNet(why) {
    if (!S.active || !N.mode) return;
    if (why === 'closed') { NET.leave(); clearAnim(); showReady(); return; }
    if (why === 'leave') { leave(); return; }
    if (S.round !== N.round) { S.round = N.round; S.lastSeq = null; S.sheet = ''; S.pick = null; S.revealStep = 0; S.map = { scale: 0, tx: 0, ty: 0, mode: S.map.mode || 'fixed', followSeat: -1 }; }
    checkEvents();
    if (N.phase === 'room') {
      if (S.page !== 'help' && S.page !== 'avatar' && S.page !== 'invite' && S.page !== 'board') showRoom();
      return;
    }
    if (N.phase === 'playing') maybeOpening();
    if (N.phase === 'playing' || N.phase === 'over') {
      if (S.page && S.page !== 'menu' && S.page !== 'help' && S.page !== 'invite' && S.page !== 'board' && S.page !== 'saves' && S.page !== 'history') hidePanel();
      else draw();
      return;
    }
    draw();
  }

  /* ---------- 進出與按鈕 ---------- */
  function open() {
    S.active = true; BR.showScreen('richman'); NET.leave(true); NET.setBody(pref().body); ensureAssets();
    clearAnim(); S.lastSeq = null; S.round = null; S.sheet = ''; S.pick = null; S.revealStep = 0;
    BR.ensureAudio(); showReady(); bgmSync();
  }
  function leave() {
    clearAnim(); S.active = false; bgmSync();
    NET.leave(true); voiceHome();
    $('rm-panel').classList.add('hidden'); S.panel = false; S.page = ''; S.panelPage = '';
    var root = $('rm-root'); if (root) root.innerHTML = '';
    BR.backToHall();
  }
  function onAvatarChange() { if (S.active && N.mode) NET.updateMe(); }
  function act(action) { if (S.opening) return false; S.sheet = ''; S.pick = null; var ok = NET.act(action); draw(true); return ok; }
  function pickTile(pos) { // 地圖選目標：點格子（選格）或點棋子所在格（選人）
    if (!S.pick || !myTurn() || !N.v) return;
    if (S.pick.kind === 'tile') {
      if (validTiles(S.pick.card).indexOf(pos) >= 0) act({ type: 'card', card: S.pick.card, tile: pos, pos: pos });
      else { showToast(tilePickReason(S.pick.card, pos)); draw(true); }
      return;
    }
    var here = validPlayers(S.pick.card).filter(function (i) { return N.v.players[i].pos === pos && !N.v.players[i].bankrupt; });
    if (here.length === 1) act({ type: 'card', card: S.pick.card, target: here[0] });
    else if (here.length > 1) { showToast('這格有 ' + here.length + ' 個人，點上方玩家選一個'); draw(true); }
    else {
      var anyHere = N.v.players.map(function (p, i) { return i; }).filter(function (i) { return N.v.players[i].pos === pos; });
      showToast(anyHere.length ? playerPickReason(S.pick.card, anyHere[0]) : '這格沒有人，點亮起來的棋子或上方玩家');
      draw(true);
    }
  }
  function onAction(b) {
    var a = b.dataset.rm, v = b.dataset.v;
    if (a === 'avatar') { BR.openAvatarPicker(); return; }
    if (a === 'music') { BR.toggleMusic(); bgmSync(); if (S.page === 'menu') menu(); return; }
    if (a === 'sfx') { BR.toggleSfx(); if (S.page === 'menu') menu(); return; }
    BR.ensureAudio(); bgmSync();
    if (a !== 'tile') BR.sfx('click');
    if (a === 'pref-rounds-unlimited') { // 不限回合開關：再按一次回該人數預設
      if (pref().rounds === 0) setPref({ roundsCustom: false });
      else setPref({ rounds: 0, roundsCustom: true });
      showSetup();
    }
    else if (a === 'room-rounds-unlimited') { var ru = N.rounds === 0 ? '' : 0; NET.setRoom({ rounds: ru }); setPref(ru === '' ? { roundsCustom: false } : { rounds: 0, roundsCustom: true }, N.playerCount); }
    else if (a === 'pref-god' || a === 'pref-gods-all' || a === 'pref-gods-none') {
      var cur = pref().godsEnabled.slice();
      if (a === 'pref-gods-all') cur = E.GODS.slice();
      else if (a === 'pref-gods-none') cur = [];
      else if (cur.indexOf(v) >= 0) cur = cur.filter(function (t) { return t !== v; }); else cur.push(v);
      setPref({ godsEnabled: E.normGodsEnabled(cur) }); showSetup();
    }
    else if (a === 'room-god' || a === 'room-gods-all' || a === 'room-gods-none') {
      var cur2 = E.normGodsEnabled(N.godsEnabled).slice();
      if (a === 'room-gods-all') cur2 = E.GODS.slice();
      else if (a === 'room-gods-none') cur2 = [];
      else if (cur2.indexOf(v) >= 0) cur2 = cur2.filter(function (t) { return t !== v; }); else cur2.push(v);
      NET.setRoom({ godsEnabled: E.normGodsEnabled(cur2) }); setPref({ godsEnabled: E.normGodsEnabled(cur2) }, N.playerCount);
    }
    else if (a === 'pref-startcard-plus' || a === 'pref-startcard-minus' || a === 'room-startcard-plus' || a === 'room-startcard-minus') {
      var isRoom = a.indexOf('room-') === 0, curList = (E.normStartCards(isRoom ? N.startCards : pref().startCards) || []).slice();
      if (a.slice(-4) === 'plus') { if (curList.length < E.HAND_MAX && E.CARDS.indexOf(v) >= 0) curList.push(v); }
      else { var ix = curList.indexOf(v); if (ix >= 0) curList.splice(ix, 1); }
      if (isRoom) { NET.setRoom({ startCards: curList }); setPref({ startCards: curList }, N.playerCount); }
      else { setPref({ startCards: curList }); showSetup(); }
    }
    else if (a === 'pref-color' || a === 'room-color' || a === 'guest-color') {
      setPref({ color: v }, a === 'pref-color' ? pref().playerCount : N.playerCount); NET.setColor(v);
      if (a === 'pref-color') showSetup(); else if (a === 'guest-color') showRoom();
    }
    else if (a.indexOf('pref-') === 0) {
      var k = a.slice(5), o = {};
      o[k === 'players' ? 'playerCount' : k === 'secs' ? 'turnSecs' : k === 'dice' ? 'diceCount' : k === 'price' ? 'priceMult' : k === 'bank' ? 'bankEnabled' : k === 'shop' ? 'shopEnabled' : k === 'aishop' ? 'aiShopEnabled' : k === 'startmode' ? 'startCardsEnabled' : k] = k === 'body' ? v : (k === 'bank' || k === 'shop' || k === 'aishop' || k === 'startmode') ? v === '1' : Number(v);
      if (k === 'dice') o.diceCustom = true;
      setPref(o); if (k === 'body') NET.setBody(v); showSetup();
    }
    else if (a.indexOf('room-') === 0 && a !== 'room') {
      var k2 = a.slice(5);
      if (k2 === 'body') { setPref({ body: v }); NET.setBody(v); showRoom(); }
      else if (k2 === 'players') { var np = pref(Number(v)); setPref({ playerCount: np.playerCount }); NET.setColor(np.color); NET.setRoom(np); }
      else { var o2 = {}; o2[k2 === 'secs' ? 'turnSecs' : k2 === 'dice' ? 'diceCount' : k2 === 'price' ? 'priceMult' : k2 === 'bank' ? 'bankEnabled' : k2 === 'shop' ? 'shopEnabled' : k2 === 'aishop' ? 'aiShopEnabled' : k2 === 'startmode' ? 'startCardsEnabled' : k2] = (k2 === 'bank' || k2 === 'shop' || k2 === 'aishop' || k2 === 'startmode') ? v === '1' : Number(v); if (k2 === 'dice') o2.diceCustom = true; NET.setRoom(o2); setPref(o2, N.playerCount); }
    }
    else if (a === 'setup') { NET.leave(true); showSetup(); }
    else if (a === 'solo') { var p = pref(); NET.setColor(p.color); NET.leave(true); NET.setColor(p.color); resetRound(); hidePanelQuiet(); NET.solo(p); }
    else if (a === 'resume') { resetRound(); if (!NET.resume(true)) showReady(); else hidePanelQuiet(); }
    else if (a === 'resume-net') { resetRound(); if (!NET.resume()) showReady(); else hidePanelQuiet(); }
    else if (a === 'rooms') { S.roomSig = ''; showRooms(); }
    else if (a === 'create') { NET.forget(); resetRound(); NET.setColor(pref().color); NET.create(pref()); }
    else if (a === 'join') {
      var r = NET.rooms().filter(function (x) { return x.roomId === b.dataset.room; })[0];
      if (!r) { BR.toast('這個房間剛剛關掉了'); showRooms(); } else { resetRound(); NET.setColor(pref(r.playerCount).color); NET.join(r); }
    }
    else if (a === 'net-start') NET.start();
    else if (a === 'invite') showInvite();
    else if (a === 'copy-invite') copyInvite(b);
    else if (a === 'invite-back') { if (N.phase === 'room') showRoom(); else hidePanel(); }
    else if (a === 'close') hidePanel();
    else if (a === 'board') showBoard();
    else if (a === 'lb-type') { S.lbType = v; showPanel(lbHTML()); }
    else if (a === 'auto') { hidePanel(); NET.setAuto(!NET.auto()); }
    else if (a === 'ready') showReady();
    else if (a === 'menu') menu();
    else if (a === 'saves') { S.saveConfirm = null; showSaves(); }
    else if (a === 'history') { showHistory(); }
    else if (a === 'save-slot') {
      var si = Number(v), slotsNow = NET.saveSlots();
      if (slotsNow[si]) { S.saveConfirm = { action: 'save', slot: si }; showSaves(); }
      else { var sr = NET.saveSlot(si, false); BR.toast(sr.ok ? '存好了：存檔 ' + (si + 1) : '存不了：' + (sr.error === 'online' ? '連線局不能存檔' : '現在不能存')); showSaves(); }
    }
    else if (a === 'load-slot') { S.saveConfirm = { action: 'load', slot: Number(v) }; showSaves(); }
    else if (a === 'delete-slot') { S.saveConfirm = { action: 'delete', slot: Number(v) }; showSaves(); }
    else if (a === 'save-cancel') { S.saveConfirm = null; showSaves(); }
    else if (a === 'save-confirm') {
      var cf = S.saveConfirm, ci = Number(v); S.saveConfirm = null;
      if (!cf || cf.slot !== ci) { showSaves(); return; }
      if (cf.action === 'save') { var r1 = NET.saveSlot(ci, true); BR.toast(r1.ok ? '覆蓋存好了：存檔 ' + (ci + 1) : '存不了'); showSaves(); }
      else if (cf.action === 'delete') { var r2 = NET.deleteSlot(ci); BR.toast(r2.ok ? '存檔 ' + (ci + 1) + ' 刪掉了' : '刪不了'); showSaves(); }
      else { resetRound(); var r3 = NET.loadSlot(ci); if (r3.ok) { hidePanelQuiet(); BR.toast('讀取存檔 ' + (ci + 1) + '，繼續玩'); draw(true); } else { BR.toast('讀不了：' + (r3.error === 'online' ? '連線中不能讀檔' : '這個存檔壞了')); showSaves(); } }
    }
    else if (a === 'room') showRoom();
    else if (a === 'help') {
      var from = S.page; S.page = 'help';
      help(from === 'menu' ? 'menu' : from === 'invite' ? 'invite-back' : N.mode && N.phase === 'room' ? 'room' : N.mode ? 'close' : 'ready');
    }
    else if (a === 'roll') { if (myTurn()) act({ type: 'roll' }); }
    else if (a === 'buy') { if (myTurn()) act({ type: 'buy' }); }
    else if (a === 'buy-build') { if (myTurn()) act({ type: 'buy', build: true }); }
    else if (a === 'upgrade') { if (myTurn()) act({ type: 'upgrade' }); }
    else if (a === 'decline') { if (myTurn()) act({ type: 'decline' }); }
    else if (a === 'bank-pass') { if (myTurn()) act({ type: 'bankPass', op: b.dataset.op, amount: b.dataset.amt === 'all' ? 'all' : Number(b.dataset.amt) }); }
    else if (a === 'bank-loan') { if (myTurn()) act({ type: 'bankLoan' }); }
    else if (a === 'bank-repay') { if (myTurn()) act({ type: 'bankRepay' }); }
    else if (a === 'shop-buy' || a === 'shop-sell') { S.shopConfirm = { op: a === 'shop-buy' ? 'buy' : 'sell', card: v }; draw(true); }
    else if (a === 'shop-back') { S.shopConfirm = null; draw(true); }
    else if (a === 'shop-confirm') { if (myTurn() && S.shopConfirm) { var sc = S.shopConfirm; S.shopConfirm = null; act({ type: sc.op === 'buy' ? 'shopBuy' : 'shopSell', card: sc.card }); } }
    else if (a === 'end') { if (myTurn()) act({ type: 'end' }); }
    else if (a === 'pardon') { if (myTurn()) act({ type: 'pardon' }); }
    else if (a === 'free-card') { if (myTurn()) act({ type: 'freeCard' }); }
    else if (a === 'player-info') { S.playerInfo = Number(v); S.sheet = 'player-info'; draw(true); }
    else if (a === 'cards') { S.sheet = 'cards'; draw(true); }
    else if (a === 'assets') { S.sheet = 'assets'; draw(true); }
    else if (a === 'sheet-close') { S.sheet = ''; draw(true); }
    else if (a === 'card') {
      S.cardSel = v;
      if (v === 'deed') { S.deedTile = N.v.players[N.me].pos; S.sheet = 'deed-confirm'; } // 購地卡只買腳下地：直接跳明細確認，不選地圖目標
      else if (['roadblock', 'demolish', 'seal', 'missile'].indexOf(v) >= 0) { // 地圖選格：關抽屜、亮格直接點
        if (!validTiles(v).length) { showToast(noTileReason(v)); draw(true); return; }
        S.sheet = ''; S.pick = { card: v, kind: 'tile' };
      } else if (['turtle', 'steal', 'trap'].indexOf(v) >= 0) { // 地圖選人：點棋子或上方玩家列
        if (!validPlayers(v).length) { showToast(noPlayerReason(v)); draw(true); return; }
        S.sheet = ''; S.pick = { card: v, kind: 'player' };
      } else S.sheet = v === 'dice' ? 'card-dice' : v === 'sendgod' ? 'card-sendgod' : 'card-confirm';
      draw(true);
    }
    else if (a === 'opening-skip') { finishOpening(); }
    else if (a === 'pick-cancel') { S.pick = null; S.sheet = 'cards'; draw(true); }
    else if (a === 'pick-player') {
      var target = Number(v);
      if (S.pick && S.pick.kind === 'player' && myTurn()) {
        if (validPlayers(S.pick.card).indexOf(target) >= 0) act({ type: 'card', card: S.pick.card, target: target });
        else { showToast(playerPickReason(S.pick.card, target)); draw(true); }
      }
    }
    else if (a === 'card-dice') { if (myTurn()) act({ type: 'card', card: 'dice', steps: Number(v) }); }
    else if (a === 'card-sendgod') { if (myTurn()) { var sg = String(v).split(':'); act(sg[0] === 'invite' && sg[1] ? { type: 'card', card: 'sendgod', mode: 'invite', god: sg[1] } : { type: 'card', card: 'sendgod', mode: sg[0] }); } }
    else if (a === 'card-confirm') { if (myTurn()) act({ type: 'card', card: S.cardSel }); }
    else if (a === 'card-discard') { S.cardSel = v; S.sheet = 'discard-confirm'; draw(true); }
    else if (a === 'discard-confirm') { if (myTurn()) { act({ type: 'discard', card: S.cardSel }); S.sheet = 'cards'; draw(true); } }
    else if (a === 'deed-confirm') { if (myTurn() && S.deedTile >= 0) act({ type: 'card', card: 'deed', tile: S.deedTile, pos: S.deedTile }); }
    else if (a === 'deed-back') { S.sheet = 'cards'; draw(true); }
    else if (a === 'tile') { pickTile(Number(b.dataset.pos)); }
    else if (a === 'takeover') { NET.takeover(Number(v)); draw(true); }
    else if (a === 'map-follow') { setMapMode('follow'); }
    else if (a === 'map-fixed') { setMapMode('fixed'); }
    else if (a === 'cardfx-skip') { if (S.cardFx && S.cardFx.skip) S.cardFx.skip(); }
    else if (a === 'reveal-next') { S.revealStep++; if (N.v && N.v.standings && S.revealStep >= N.v.standings.length) sfx('victory'); draw(true); }
    else if (a === 'reveal-all') { S.revealStep = 99; sfx('victory'); draw(true); }
    else if (a === 'chat') {
      if (S.panel) hidePanel();
      if (BR.openHallChat) BR.openHallChat();
      else if (window.__openChat) window.__openChat();
      else BR.toast('聊天室還沒準備好');
    }
    else if (a === 'again') {
      if (N.mode === 'solo') { resetRound(); NET.solo(pref()); }
      else if (NET.boss()) NET.start();
    }
    else if (a === 'stop' || a === 'hall') {
      var room = N.mode === 'host';
      if (N.mode && N.mode !== 'solo' && N.phase === 'playing' && (N.me >= 0 || room) && !b.dataset.sure) {
        b.dataset.sure = '1';
        b.textContent = a === 'stop' ? '不算輸贏，再按一次'
          : room ? (BR.hasOthers(N) ? '會換別人當房主，再按一次' : '房間會關掉，再按一次') : '確定離開？再按一次';
        return;
      }
      if (a === 'stop') { S.page = ''; NET.stop(); } else leave();
    }
  }
  function resetRound() { clearAnim(); S.toast = null; S.lastSeq = null; S.round = null; S.sheet = ''; S.pick = null; S.revealStep = 0; S.map = { scale: 0, tx: 0, ty: 0, follow: false }; }
  function bind() {
    var enter = $('btn-enter-richman');
    if (enter) enter.addEventListener('click', function () { BR.ensureAudio(); BR.sfx('click'); open(); });
    var panel = $('rm-panel'), root = $('rm-root');
    if (panel) panel.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('[data-rm]'); if (b) onAction(b);
    });
    if (panel) panel.addEventListener('change', function (e) { // 回合數輸入框：改完才套用，空值回預設、夾 5–300
      var rinp = e.target.closest && e.target.closest('[data-rm-rounds]');
      if (rinp) {
        var rkind = rinp.dataset.rmRounds, rraw = String(rinp.value).trim();
        if (rkind === 'pref') {
          if (rraw === '') setPref({ roundsCustom: false });
          else setPref({ rounds: E.normRounds(rraw, pref().playerCount), roundsCustom: true });
          showSetup();
        } else if (rkind === 'room') {
          NET.setRoom({ rounds: rraw === '' ? '' : E.normRounds(rraw, N.playerCount) });
          setPref(rraw === '' ? { roundsCustom: false } : { rounds: E.normRounds(rraw, N.playerCount), roundsCustom: true }, N.playerCount);
        }
        return;
      }
      var inp = e.target.closest && e.target.closest('[data-rm-cash]'); if (!inp) return;
      var kind = inp.dataset.rmCash, raw = String(inp.value).trim();
      if (kind === 'pref') {
        if (raw === '') setPref({ startCashCustom: false });
        else setPref({ startCash: E.normStartCash(raw, pref().playerCount), startCashCustom: true });
        showSetup();
      } else if (kind === 'room') {
        NET.setRoom({ startCash: raw === '' ? '' : E.normStartCash(raw, N.playerCount) });
        setPref(raw === '' ? { startCashCustom: false } : { startCash: E.normStartCash(raw, N.playerCount), startCashCustom: true }, N.playerCount);
      }
    });
    if (root) root.addEventListener('click', function (e) {
      bgmSync();
      if (Date.now() - S.suppressClick < 400) return; // 剛拖完地圖不誤觸
      var b = e.target.closest && e.target.closest('[data-rm]'); if (b) { onAction(b); return; }
      var pickEl = e.target.closest && e.target.closest('[data-pick-tile]');
      if (pickEl && S.pick) { pickTile(Number(pickEl.dataset.pickTile)); return; }
      var tile = e.target.closest && e.target.closest('[data-info]'); // 點格看詳情（不用 data-rm，拖地圖才不會被擋）
      if (tile && N.v) { S.tileInfo = Number(tile.dataset.info); S.sheet = 'tile-info'; draw(true); }
    });
    /* 地圖操作定版：按住拖曳平移＋兩指縮放（pointer 統一處理觸控與滑鼠）。
       手勢基準在手指數變化時重設：雙指以中點錨定的地圖點跟著中點走（縮放同時可平移），
       放開一指剩單指拖曳不跳位；手勢中不播 transition，跟手即時。 */
    if (root) {
      var pointers = {};
      /* 增量式手勢：每一步用上一位置算位移/倍率比。舊版用手勢起點當基準，
         縮到上限再反向合指要先走完死區才反應（黏滯感主因）；增量式反向立刻跟手。 */
      var gestureReset = function () {
        var ids = Object.keys(pointers);
        if (!ids.length) { S.drag = null; return; }
        var pts = ids.map(function (id) { return pointers[id]; });
        S.drag = { moved: !!(S.drag && S.drag.moved),
          last: pts.map(function (p) { return { x: p.x, y: p.y }; }),
          lastDist: pts.length === 2 ? Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) : 0,
          lastMid: { x: pts.reduce(function (a, p) { return a + p.x; }, 0) / pts.length,
                     y: pts.reduce(function (a, p) { return a + p.y; }, 0) / pts.length } };
      };
      root.addEventListener('pointerdown', function (e) {
        var fab = e.target.closest && e.target.closest('#rm-fabgroup');
        if (fab) { // 骰子+卡片整組拖曳（全人數）：移動超過門檻才算拖，輕點照常按按鈕
          var fw = wrapEl(); if (!fw) return;
          var fr = fw.getBoundingClientRect(), fp = fabPos();
          S.fabDrag = { id: e.pointerId, startX: e.clientX, startY: e.clientY, origX: fp.x, origY: fp.y,
            rect: { left: fr.left, top: fr.top, width: fr.width, height: fr.height }, moved: false };
          try { fab.setPointerCapture(e.pointerId); } catch (err) {}
          return;
        }
        var w = e.target.closest && e.target.closest('#rm-mapwrap');
        if (!w) return;
        /* 第一指按在按鈕上＝按鈕；已有一指在地圖上、第二指落在按鈕/小地圖上＝加入縮放，不觸發按鈕 */
        if (e.target.closest('[data-rm]') && !Object.keys(pointers).length) return;
        if (e.target.closest('.rm-fabgroup') && !Object.keys(pointers).length) return;
        if (Object.keys(pointers).length >= 2) return; // 第三指不參與，避免基準亂跳
        if (!S.map.scale) applyMap();
        pointers[e.pointerId] = { x: e.clientX, y: e.clientY, t: Date.now() };
        try { w.setPointerCapture(e.pointerId); } catch (err) {} // 手指滑出框外也收得到 move/up
        if (e.cancelable) e.preventDefault(); // 不讓瀏覽器捲動/圖片拖曳搶手勢
        gestureReset();
        w.classList.add('rm-dragging');
      });
      root.addEventListener('pointermove', function (e) {
        if (S.fabDrag && e.pointerId === S.fabDrag.id) {
          var fd = S.fabDrag, dx = e.clientX - fd.startX, dy = e.clientY - fd.startY;
          if (Math.hypot(dx, dy) > 8) fd.moved = true;
          if (fd.moved) {
            var fel0 = $('rm-fabgroup'), halfW = fel0 ? fel0.offsetWidth / 2 / fd.rect.width : 0.42;
            S.fabPos = { x: Math.max(halfW, Math.min(1 - halfW, fd.origX + dx / fd.rect.width)),
                         y: Math.max(0.1, Math.min(0.9, fd.origY + dy / fd.rect.height)) };
            var fel = $('rm-fabgroup');
            if (fel) { fel.style.left = (S.fabPos.x * 100) + '%'; fel.style.top = (S.fabPos.y * 100) + '%'; fel.classList.add('rm-fab-dragging'); }
          }
          if (e.cancelable) e.preventDefault();
          return;
        }
        if (!pointers[e.pointerId] || !S.drag) return;
        pointers[e.pointerId].x = e.clientX; pointers[e.pointerId].y = e.clientY;
        var ids = Object.keys(pointers), w = wrapEl(); if (!w) return;
        var rect = w.getBoundingClientRect(), d = S.drag;
        var pts = ids.map(function (id) { return pointers[id]; });
        var mid = { x: pts.reduce(function (a, p) { return a + p.x; }, 0) / pts.length,
                    y: pts.reduce(function (a, p) { return a + p.y; }, 0) / pts.length };
        if (ids.length === 2 && d.lastDist > 0) {
          var dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
          var old = S.map.scale;
          var next = Math.max(fitScale(w), Math.min(3.2, old * dist / d.lastDist));
          /* 上一中點底下的地圖點錨住、跟著新中點走：縮放同時平移，錨點不漂移 */
          var ax = (d.lastMid.x - rect.left - S.map.tx) / (w.clientWidth * old);
          var ay = (d.lastMid.y - rect.top - S.map.ty) / (w.clientHeight * old);
          S.map.scale = next;
          S.map.tx = mid.x - rect.left - ax * w.clientWidth * next;
          S.map.ty = mid.y - rect.top - ay * w.clientHeight * next;
          d.moved = true;
          d.lastDist = dist;
          applyMap(false);
        } else if (ids.length === 1) {
          var dx = mid.x - d.lastMid.x, dy = mid.y - d.lastMid.y;
          if (Math.hypot(e.clientX - (d.startX === undefined ? e.clientX : d.startX),
                         e.clientY - (d.startY === undefined ? e.clientY : d.startY)) > 6) d.moved = true;
          if (d.startX === undefined) { d.startX = e.clientX; d.startY = e.clientY; }
          if (d.moved) { S.map.tx += dx; S.map.ty += dy; applyMap(false); }
        }
        d.lastMid = mid;
        d.last = pts.map(function (p) { return { x: p.x, y: p.y }; });
        if (e.cancelable) e.preventDefault();
      });
      /* 輕點格子看詳情：pointer capture 會把 click 改送地圖框、格子收不到，
         所以在 pointerup 用座標找最近的格子（拖曳/縮放過就不算輕點）。 */
      var tapTile = function (e) {
        var w = wrapEl(); if (!w || !N.v || !S.map.scale) return;
        /* 棋子頭伸出格子上方：點到棋子本身就選棋子站的格（飛彈打人不會打到上一格） */
        var pawnEls = w.querySelectorAll('.rm-pawn[data-seat], .rm-hospital-pawn[data-seat]');
        for (var pi = 0; pi < pawnEls.length; pi++) {
          var pr = pawnEls[pi].getBoundingClientRect();
          if (e.clientX >= pr.left - 8 && e.clientX <= pr.right + 8 && e.clientY >= pr.top - 8 && e.clientY <= pr.bottom + 8) {
            var seat = Number(pawnEls[pi].dataset.seat), ptile = N.v.players[seat] ? N.v.players[seat].pos : -1;
            if (ptile >= 0) { S.suppressClick = Date.now(); if (S.pick) pickTile(ptile); else { S.tileInfo = ptile; S.sheet = 'tile-info'; draw(true); } return; }
          }
        }
        var rect = w.getBoundingClientRect(), sizeW = w.clientWidth * S.map.scale, sizeH = w.clientHeight * S.map.scale;
        var mx = (e.clientX - rect.left - S.map.tx) / sizeW, my = (e.clientY - rect.top - S.map.ty) / sizeH;
        var coords = tileCoords(N.v), best = -1, bestD = 1e9;
        coords.forEach(function (c, i) {
          var dx = (mx - c.x) * sizeW, dy = (my - c.y) * sizeH, d = Math.hypot(dx, dy);
          if (d < bestD) { bestD = d; best = i; }
        });
        if (best < 0 || bestD > Math.max(34, coords[best].w * sizeW * 0.75)) {
          if (S.pick) { S.suppressClick = Date.now(); showToast(S.pick.kind === 'tile' ? '點地圖上亮起來的格子' : '點亮起來的棋子，或點上方玩家'); draw(true); }
          return;
        }
        S.suppressClick = Date.now(); // 後續 click 不要再處理一次
        if (S.pick) pickTile(best);
        else { S.tileInfo = best; S.sheet = 'tile-info'; draw(true); }
      };
      var endDrag = function (e) {
        if (S.fabDrag && e.pointerId === S.fabDrag.id) {
          if (S.fabDrag.moved) { // 拖完不誤觸按鈕/格子，位置記住
            S.suppressClick = Date.now();
            try { localStorage.setItem('catmj-richman-fab', JSON.stringify(S.fabPos)); } catch (err) {}
            var fel2 = $('rm-fabgroup'); if (fel2) fel2.classList.remove('rm-fab-dragging');
          }
          S.fabDrag = null; return;
        }
        if (!pointers[e.pointerId]) return;
        var p = pointers[e.pointerId], single = Object.keys(pointers).length === 1;
        delete pointers[e.pointerId];
        if (S.drag && S.drag.moved) S.suppressClick = Date.now();
        else if (e.type === 'pointerup' && single && Date.now() - (p.t || 0) < 700) tapTile(e);
        if (Object.keys(pointers).length) gestureReset(); // 剩一指：以目前位置重設基準，繼續拖不跳
        else { S.drag = null; var ww = wrapEl(); if (ww) ww.classList.remove('rm-dragging');
          if (S.drawPending) { S.drawPending = false; draw(true); } } // 手勢中延後的重繪放開後補上
      };
      root.addEventListener('pointerup', endDrag);
      root.addEventListener('pointercancel', endDrag);
      root.addEventListener('wheel', function (e) {
        var w = e.target.closest && e.target.closest('#rm-mapwrap'); if (!w) return;
        e.preventDefault();
        var rect = w.getBoundingClientRect();
        zoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX - rect.left, e.clientY - rect.top, false);
      }, { passive: false });
      window.addEventListener('resize', function () { if (S.active) applyMap(); });
    }
    setInterval(function () { if (S.active) tickText(); }, 500);
    setInterval(function () { if (!N.mode) onRooms(); }, 2000);
    N.onChange = onNet; N.onRooms = onRooms; N.onOver = lbSave;
    if (Object.keys(lbQueue).length) setTimeout(lbFlush, 5000);
    window.addEventListener('online', function () { lbFlush(); });
  }
  bind();
  window.RichmanBoard = { listHTML: lbListHTML, refresh: lbRefresh,
    debug: function () { return { games: lbGames, queue: lbQueue }; } };
  window.Richman = {
    open: open,
    joinRoom: function (id) { open(); onAction({ dataset: { rm: 'join', room: id } }); },
    back: function (same) { open(); onAction({ dataset: { rm: same ? 'resume-net' : 'create' } }); },
    onAvatarChange: onAvatarChange,
    debug: function () { return S; },
    pref: pref, setPref: setPref // 設定依人數分開記（測試/除錯用）
  };
})();
