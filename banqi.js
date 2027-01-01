/* 暗棋 banqi.js — 畫面：單人跟電腦下、連線下、觀戰。規則與電腦在 banqi-engine.js，房間在 banqi-net.js */
(function () {
  'use strict';
  var E = window.BanqiEngine, NET = window.BanqiNet, BR = window.__banqiBridge;
  if (!E || !NET || !BR) return;
  var SOLO = 'catmj-banqi-solo', PREF = 'catmj-banqi-pref', LV = { easy: '簡單', normal: '普通', hard: '厲害' };
  var S = { active: false, net: false, phase: 'ready', page: '', g: null, v: null, me: 0, who: [], sel: -1, shown: null, panel: false };
  function $(id) { return document.getElementById(id); }
  function load(k) { try { return JSON.parse(localStorage.getItem(k)) || null; } catch (e) { return null; } }
  function store(k, v) { try { if (v) localStorage.setItem(k, JSON.stringify(v)); else localStorage.removeItem(k); } catch (e) {} }
  function pref() { var p = load(PREF) || {}; return { level: E.normLevel(p.level), score: p.score || {} }; }
  function setPref(o) { store(PREF, Object.assign(pref(), o)); }
  function myName() { return BR.state.nickname || '家人'; }

  /* ---------- 棋盤 ---------- */
  function pieceHTML(p) {
    if (!p) return '';
    if (p === E.HID) return '<span class="bq-p bq-hid"></span>';
    return '<span class="bq-p ' + (p < 8 ? 'bq-red' : 'bq-black') + '"><b>' + E.NAMES[p] + '</b></span>';
  }
  function label(i, p) {
    return '第 ' + ((i >> 2) + 1) + ' 排第 ' + ((i & 3) + 1) + ' 個，' + (!p ? '空格' : p === E.HID ? '還沒翻' : (p < 8 ? '紅' : '黑') + E.NAMES[p]);
  }
  function buildBoard() {
    var h = ''; for (var i = 0; i < 32; i++) h += '<button type="button" class="bq-cell" data-i="' + i + '"></button>';
    $('bq-board').innerHTML = h; S.cells = [].slice.call($('bq-board').children); S.drawn = [];
  }
  /* 哪一種排法棋子最大就用哪一種：資料放旁邊／放上下，棋盤直放／橫放 */
  function layout() {
    var box = $('banqi'); if (!S.active || !box.clientWidth) return;
    var cs = getComputedStyle(box), W = box.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight),
      H = box.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom), side = 90, bars = S.tags ? 160 : 128, edge = 10, best = null;
    [['side', 4, 8], ['side', 8, 4], ['bars', 4, 8], ['bars', 8, 4]].forEach(function (o) {
      if (o[0] === 'bars' && !S.net && W < 500) return; // 單人多一顆「重新開始」，窄手機放上面會把名牌擠扁
      var c = Math.floor(Math.min((W - edge - (o[0] === 'side' ? side : 0)) / o[1], (H - edge - (o[0] === 'bars' ? bars : 0)) / o[2]));
      if (!best || c > best.c) best = { c: c, how: o[0], cols: o[1] };
    });
    box.classList.toggle('bq-side', best.how === 'side'); box.classList.toggle('bq-bars', best.how === 'bars');
    $('bq-board').classList.toggle('bq-wide', best.cols === 8);
    box.style.setProperty('--cell', Math.max(24, best.c) + 'px'); S.cell = best.c; fit();
  }
  /* 旁邊資料太長就一級一級縮小，棋盤大小不變 */
  function fit() {
    var box = $('banqi'), lv = 0;
    for (; lv < 4; lv++) {
      box.dataset.tight = lv;
      var h = 0; [].forEach.call(box.querySelectorAll('#bq-again,.bq-plate,.bq-say>*,.bq-tools>*'), function (el) { h += el.offsetHeight + (el.offsetHeight ? 6 : 0); });
      if (!box.classList.contains('bq-side') || h <= box.clientHeight - 10) break;
    }
  }
  var AI = MJ.AI_IDENTITIES[0]; // 單人的對手
  function names(i) { return S.who[i] || { name: '？', avatar: 'handsome' }; }
  function myTurn() { return S.phase === 'playing' && S.me >= 0 && S.v && !S.v.over && S.v.turn === S.me; }
  function mine(p) { return p && p !== E.HID && S.v.colors && E.colorOf(p) === S.v.colors[S.me]; }

  function plate(el, i) {
    var v = S.v, w = names(i), color = v.colors ? v.colors[i] : -1, count = {}, chips = '';
    // 這個人吃掉的棋（對方的顏色），同一種合在一起
    v.dead.forEach(function (p) { if (color >= 0 && E.colorOf(p) !== color) count[p] = (count[p] || 0) + 1; });
    Object.keys(count).sort(function (a, b) { return b - a; }).forEach(function (p) {
      chips += '<span class="bq-chip">' + pieceHTML(Number(p)) + (count[p] > 1 ? '<i>' + count[p] + '</i>' : '') + '</span>';
    });
    var on = !S.net || NET.online(i);
    var html = '<div class="bq-who">' + BR.hostAvatar(BR.avatarSVG(w.avatar, 42), S.net && !!w.id && w.id === NET.state.hostId) + '<div><b class="bq-name">' + BR.esc(w.name) + '</b><span class="bq-color ' +
      (color === 0 ? 'red' : color === 1 ? 'black' : '') + '">' + (!on ? '斷線' : color === 0 ? '紅棋' : color === 1 ? '黑棋' : '未定') + '</span></div></div>' +
      '<div class="bq-chips" aria-label="吃掉的棋">' + chips + '</div>';
    if (el._h !== html) { el._h = html; el.innerHTML = html; }
    el.classList.toggle('turn', S.phase === 'playing' && !v.over && v.turn === i);
  }
  function statusText() {
    var v = S.v, left = E.QUIET_MAX - v.quiet;
    if (S.phase === 'over') return '結束了';
    if (S.net && NET.state.lost) return BR.lostText(NET.state.lost);
    if (S.net && !(NET.online(0) && NET.online(1))) return myTurn() ? '對方斷線\n你先下' : '有人斷線';
    if (myTurn() && v.run >= 0) return '可以再吃！不吃按停手';
    var t = myTurn() ? (v.colors ? '換你了' : '換你，翻一顆') : v.run >= 0 ? names(v.turn).name + ' 連吃' : names(v.turn).name + ' ' + (BR.paceThink ? BR.paceThink() : '思考中') + '…已等 ' + (BR.thinkSecs ? BR.thinkSecs('banqi/' + v.ply + '/' + v.turn) : 0) + ' 秒';
    return left <= 10 && !v.over ? t + '\n剩 ' + left + ' 步和局' : t;
  }
  function say(t) {
    S.note = t; clearTimeout(S.noteTimer); draw();
    S.noteTimer = setTimeout(function () { S.note = ''; if (S.active) draw(); }, 2600);
  }
  function draw(animate) {
    if (BR.seatWatch && NET.state.seats) BR.seatWatch(NET.state.seats);
    var v = S.v; if (!v) return;
    var ts = [], from = S.sel;
    if (!myTurn()) S.sel = from = -1;
    if (myTurn() && v.run >= 0) S.sel = from = v.run;
    if (from >= 0) { if (!mine(v.cells[from])) S.sel = from = -1; else ts = v.run >= 0 ? E.capsFrom(v.cells, from) : E.targets(v.cells, from); }
    var L = v.last || {}, hint = S.hint || {};
    S.cells.forEach(function (el, i) {
      var p = v.cells[i];
      if (S.drawn[i] !== p) { S.drawn[i] = p; el.innerHTML = pieceHTML(p); }
      el.className = 'bq-cell' + (i === from ? ' sel' : '') + (ts.indexOf(i) >= 0 ? p ? ' eat' : ' go' : '') +
        (L.f === i || L.b === i ? ' last' : L.a === i ? ' was' : '') + (hint.f === i || hint.a === i || hint.b === i ? ' hint' : '');
      el.setAttribute('aria-label', label(i, p));
    });
    if (animate) motion(L);
    var bottom = S.me >= 0 ? S.me : 0;
    plate($('bq-opp'), 1 - bottom); plate($('bq-mine'), bottom);
    var st = $('bq-status'); st.textContent = S.note || statusText(); st.classList.toggle('mine', myTurn()); st.classList.toggle('room-lost', !!(S.net && NET.state.lost));
    $('bq-stop').classList.toggle('hidden', !(myTurn() && v.run >= 0));
    $('bq-hint').classList.toggle('hidden', S.net || S.phase !== 'playing' || (myTurn() && v.run >= 0));
    $('bq-again').classList.toggle('hidden', S.net || (S.phase !== 'playing' && S.phase !== 'over'));
    $('bq-hint').disabled = !myTurn() || !!S.hinting;
    var wait = S.net && S.phase === 'playing' && !NET.state.lost && !(NET.online(0) && NET.online(1)) && (S.me >= 0 || NET.isHost());
    $('bq-abort').classList.toggle('hidden', !wait);
    $('bq-watch').classList.toggle('hidden', !(S.net && S.me < 0) || !!wait); // 小手機放不下三樣，先讓「不等了」
    var tags = document.querySelector('#banqi .bq-plate .two-av') ? 2 : 0; if (S.tags !== tags) { S.tags = tags; $('banqi').classList.toggle('bq-two', !!tags); }
    layout();
  }
  function motion(L) {
    var to = L.f != null ? L.f : L.b; if (to == null || !S.cells[to]) return;
    var el = S.cells[to].firstChild; if (!el || !el.animate) return;
    if (L.f != null) { el.animate([{ transform: 'rotateY(90deg) scale(1.1)' }, { transform: 'none' }], { duration: 260, easing: 'ease-out' }); return; }
    var a = S.cells[L.a], b = S.cells[to];
    el.animate([{ transform: 'translate(' + (a.offsetLeft - b.offsetLeft) + 'px,' + (a.offsetTop - b.offsetTop) + 'px) scale(1.12)' }, { transform: 'none' }], { duration: 260, easing: 'ease-in-out' });
  }
  /* 盤面有新的一步：播動畫和聲音 */
  function show(v, quietly) {
    var old = S.shown, fresh = !quietly && old && (old.ply !== v.ply);
    S.v = v; S.hint = null; if (fresh) S.note = '';
    if (!old || old.turn !== v.turn || fresh) S.sel = -1;
    S.shown = { ply: v.ply, turn: v.turn };
    draw(fresh);
    if (fresh && v.last) BR.sfx(v.last.f != null ? 'st-flip' : v.last.cap ? 'pong' : 'discard');
    if (myTurn() && old && old.turn !== v.turn && S.net) setTimeout(function () { if (myTurn()) BR.sfx('turn-mine'); }, 350);
  }

  /* ---------- 點棋盤 ---------- */
  function tap(i) {
    if (S.phase !== 'playing' || S.me < 0) return;
    if (!myTurn()) { say('還沒輪到你'); return; }
    var v = S.v, p = v.cells[i];
    if (v.run >= 0) {
      if (E.capsFrom(v.cells, v.run).indexOf(i) >= 0) go({ a: v.run, b: i }); else say('用同一顆繼續吃，或按停手');
      return;
    }
    if (S.sel >= 0 && S.sel !== i && E.targets(v.cells, S.sel).indexOf(i) >= 0) { go({ a: S.sel, b: i }); return; }
    if (p === E.HID) { go({ f: i }); return; }
    if (mine(p)) { S.sel = S.sel === i ? -1 : i; BR.sfx(S.sel < 0 ? 'b2-deselect' : 'b2-select'); draw(); return; }
    if (S.sel >= 0) {
      if (p) say(whyNot(v.cells, S.sel, i)); else { S.sel = -1; draw(); }
    } else if (p) say('這是對方的棋');
  }
  function whyNot(cells, a, b) {
    var x = E.rankOf(cells[a]), n = E.NAMES[cells[a]], m = E.NAMES[cells[b]];
    if (x === 2) return n + '要隔一顆棋才能吃';
    var near = Math.abs((a >> 2) - (b >> 2)) + Math.abs((a & 3) - (b & 3)) === 1;
    return near ? n + '吃不了' + m : '太遠了，一次只能走一格';
  }
  function go(m) {
    if (S.net) { NET.act('move', { m: m }); return; }
    if (E.play(S.g, S.me, m)) soloChanged();
  }

  /* ---------- 電腦：放在背景想，畫面不會卡 ---------- */
  var worker = null, asks = {}, askNo = 0;
  function think(view, seat, level, cb) {
    var id = ++askNo, done = false;
    function finish(m) { if (done) return; done = true; delete asks[id]; cb(m); }
    function here() { if (!done) { worker = false; finish(E.choose(view, seat, { level: level, ms: 500 })); } }
    if (worker === null && window.Worker) {
      try {
        worker = new Worker('banqi-engine.js?v=' + (window.__updateCheck ? window.__updateCheck.current() : ''));
        worker.onmessage = function (e) { if (asks[e.data.id]) asks[e.data.id](e.data.move); };
        worker.onerror = function () { worker = false; Object.keys(asks).forEach(function (k) { asks[k].here(); }); };
      } catch (e) { worker = false; }
    }
    if (!worker) { setTimeout(here, 30); return; }
    asks[id] = finish; finish.here = here;
    worker.postMessage({ id: id, view: view, seat: seat, level: level });
    setTimeout(function () { if (!done && worker) { try { worker.terminate(); } catch (e) {} } here(); }, 6000);
  }
  function aiTurn() {
    if (!S.active || S.net || S.phase !== 'playing' || S.g.over || S.g.turn === S.me) return;
    var g = S.g, ply = g.ply, run = g.run, t0 = Date.now(), no = S.thinkNo = (S.thinkNo || 0) + 1;
    think(E.view(g), g.turn, S.level, function (m) {
      setTimeout(function () {
        if (S.thinkNo !== no || !S.active || S.net || S.g !== g || g.over || g.ply !== ply || g.run !== run) return;
        if (!E.play(g, g.turn, m)) E.play(g, g.turn, E.choose(E.view(g), g.turn, { level: 'easy' }));
        soloChanged();
      }, Math.max(0, 850 - (Date.now() - t0))); // 電腦別下太快，看得清楚
    });
  }
  function hint() {
    if (S.net || !myTurn() || S.hinting) return;
    var g = S.g, ply = g.ply; S.hinting = true; draw();
    think(E.view(g), S.me, 'hard', function (m) {
      S.hinting = false;
      if (S.g !== g || g.ply !== ply || !myTurn()) { if (S.v) draw(); return; }
      S.hint = m; S.sel = m.a != null ? m.a : -1; draw();
      say(m.stop ? '建議停手' : m.f != null ? '建議翻這一顆' : S.v.cells[m.b] ? '建議吃這一顆' : '建議走這裡');
    });
  }

  /* ---------- 單人 ---------- */
  function startSolo(old) {
    var p = pref();
    S.net = false; S.me = 0; S.sel = -1; S.shown = null; S.page = '';
    clearTimeout(S.endTimer); S.thinkNo = (S.thinkNo || 0) + 1; S.hinting = false; again();
    if (old) { S.g = E.plain(old.g); S.level = E.normLevel(old.level); }
    else { S.first = S.first == null ? Math.floor(Math.random() * 2) : 1 - S.first; S.g = E.newGame(S.first); S.level = p.level; }
    S.who = [{ name: myName(), avatar: BR.state.avatarId }, AI];
    S.phase = 'playing'; hidePanel(); show(E.view(S.g), true); keepSolo();
    if (!old) say(S.g.turn === 0 ? '你先翻' : S.who[1].name + ' 先翻');
    aiTurn();
  }
  /* 右上角「重新開始」：馬上下一盤。下到一半要按兩下，免得不小心碰到；這盤不算輸贏 */
  function again(sure) {
    var b = $('bq-again'); clearTimeout(S.sureTimer);
    b.classList.toggle('sure', !!sure); b.textContent = sure ? '再按一次' : '重新開始';
    if (sure) S.sureTimer = setTimeout(again, 4000);
  }
  function restart() {
    if (S.net || (S.phase !== 'playing' && S.phase !== 'over')) return;
    if (S.phase === 'playing' && S.g.ply && !$('bq-again').classList.contains('sure')) { again(true); return; }
    startSolo();
  }
  function keepSolo() { store(SOLO, S.g.over || !S.g.ply ? null : { g: S.g, level: S.level }); }
  function savedSolo() {
    var s = load(SOLO);
    return s && s.g && Array.isArray(s.g.board) && s.g.board.length === 32 && Array.isArray(s.g.up) && !s.g.over ? s : null;
  }
  function soloChanged() {
    if (S.g.over) S.phase = 'over';
    show(E.view(S.g)); keepSolo();
    if (S.g.over) {
      var sc = pref().score, k = S.level, r = sc[k] || [0, 0, 0], w = S.g.over.winner;
      r[w === S.me ? 0 : w < 0 ? 2 : 1]++; sc[k] = r; setPref({ score: sc });
      endSoon(showSoloOver);
    } else aiTurn();
  }
  function endSoon(fn) {
    var ply = S.v.ply, round = S.round, over = S.v.over; clearTimeout(S.endTimer);
    S.endTimer = setTimeout(function () { if (S.active && S.phase === 'over' && S.v.ply === ply && S.round === round) { fn(); var w = over.winner; BR.sfx(w >= 0 && (S.me < 0 || w === S.me) ? 'b2-win' : 'b2-lose'); } }, 1100);
  }

  /* ---------- 面板 ---------- */
  function showPanel(html) {
    var bar = $('voice-bar-banqi'); $('bq-voice-home').appendChild(bar); // 語音列只有一份，先收好再換畫面
    $('bq-panel').innerHTML = '<div class="st-card">' + html + '</div>';
    var slot = $('bq-panel').querySelector('.st-voice'); if (slot) slot.appendChild(bar);
    $('bq-panel').classList.remove('hidden'); S.panel = true;
  }
  function hidePanel() { $('bq-voice-home').appendChild($('voice-bar-banqi')); $('bq-panel').classList.add('hidden'); S.panel = false; }
  function choices(kind, now, list) {
    return '<div class="st-choices bq-choices-' + list.length + '">' + list.map(function (o) {
      return '<button data-bq="' + kind + '" data-v="' + o[0] + '" aria-pressed="' + (String(now) === o[0]) + '">' + o[1] + '</button>'; }).join('') + '</div>';
  }
  var SUB = '<div class="st-sub"><button data-bq="help">玩法說明</button><button data-bq="avatar">換人物</button></div><div class="st-sub"><button data-bq="hall">回大廳</button></div>';
  function showReady() {
    S.phase = 'ready'; S.page = 'ready'; S.net = false;
    var p = pref(), r = p.score[p.level];
    showPanel('<h2>暗棋</h2>' + (NET.saved() ? '<button class="btn btn-mint" data-bq="resume-net">▶ 回到剛剛的連線房間</button>' : '') +
      (savedSolo() ? '<button class="btn btn-blue" data-bq="resume">▶ 繼續上一局</button>' : '') +
      '<div class="bq-pick"><b>電腦</b>' + choices('level', p.level, Object.keys(LV).map(function (k) { return [k, LV[k]]; })) +
      '<p>' + (r ? '我對「' + LV[p.level] + '」：' + r[0] + ' 勝 ' + r[1] + ' 敗 ' + r[2] + ' 和' : '還沒跟「' + LV[p.level] + '」的' + AI.name + '下過') + '</p></div>' +
      '<button class="btn btn-pink btn-solo" data-bq="solo">單人遊玩</button><button class="btn btn-mint btn-multi" data-bq="rooms">多人遊玩</button>' + SUB);
  }
  function help(back) {
    showPanel('<h2>玩法說明</h2><div class="st-help bq-help"><p>32 顆棋蓋著。輪到你時，<b>翻一顆</b>、<b>走一格</b>、或<b>吃一顆</b>。第一個人翻到什麼顏色，就是那個顏色。</p>' +
      '<p><b>大小：</b>帥將 ＞ 仕士 ＞ 相象 ＞ 俥車 ＞ 傌馬 ＞ 炮包 ＞ 兵卒。大的吃小的，一樣大可以互吃。</p>' +
      '<p><b>特別的：</b>兵卒可以吃將帥，將帥不能吃兵卒。</p>' +
      '<p><b>炮包：</b>走路走一格，吃棋一定要<b>隔一顆</b>（翻了沒翻都可以），什麼都能吃；隔壁的反而不能吃。</p>' +
      '<p><b>輸贏：</b>對方的棋吃光，或對方完全不能動就贏。連續 ' + E.QUIET_MAX + ' 步沒人翻也沒人吃，算和局。</p>' +
      '<p><b>電腦</b>不會偷看還沒翻的棋。</p></div><button class="btn btn-pink" data-bq="' + back + '">知道了</button>');
  }
  /* 對方已經斷線時離開，這局不算，所以不寫算輸 */
  function leaveText(lose) {
    if (!NET.isHost()) return '離開房間' + (lose ? '（算輸）' : '');
    return BR.hasOthers(NET.state) ? '離開（' + (lose ? '算輸，' : '') + '換別人當房主）' : '關閉房間';
  }
  function menu() {
    if (S.phase === 'over') { if (S.net) showNetOver(); else showSoloOver(); return; }
    var play = S.me >= 0;
    S.page = 'menu'; S.boss = NET.state.hostId;
    showPanel('<h2>選單</h2>' + (S.net ? BR.hostLine(NET.state) : '<p>' + AI.name + '：<b>' + LV[S.level] + '</b></p>') +
      '<button class="btn btn-pink" data-bq="close">繼續下棋</button>' + (S.net ? '<div class="st-voice"></div>' : '') +
      '<div class="st-sub"><button data-bq="music">音樂：' + (BR.state.musicOn ? '開' : '關') + '</button><button data-bq="sfx">音效：' + (BR.state.sfxOn ? '開' : '關') + '</button></div>' +
      '<div class="st-sub"><button data-bq="help">玩法說明</button>' + (play ? '<button data-bq="resign">認輸</button>' : '') + '</div>' +
      '<div class="st-sub"><button data-bq="' + (S.net ? 'hall' : 'ready') + '">' + (S.net ? leaveText(play && NET.online(1 - S.me)) : '離開（下次可以繼續）') + '</button></div>');
    BR.updateVoiceUI();
  }
  function overHTML() {
    var o = S.v.over, w = S.who[o.winner], l = S.who[1 - o.winner], ln = l && BR.esc(l.name);
    return '<h2>' + (!w ? '和局' : o.winner === S.me ? '🎉 你贏了！' : '🏆 ' + BR.esc(w.name) + ' 贏了') + '</h2>' + (w ? '<div class="st-who">' + BR.avatarSVG(w.avatar, 76) + '</div>' : '') +
      '<p>' + (o.why === 'all' ? ln + ' 的棋被吃光了' : o.why === 'stuck' ? ln + ' 沒有棋可以動' : o.why === 'resign' ? ln + ' 認輸' : o.why === 'left' ? ln + ' 離開了' :
        o.why === 'abort' ? '有人斷線，這局不算' : '連續 ' + E.QUIET_MAX + ' 步沒翻也沒吃') + '</p>';
  }
  function showSoloOver() {
    var r = pref().score[S.level] || [0, 0, 0];
    showPanel(overHTML() + '<p>我對「' + LV[S.level] + '」：' + r[0] + ' 勝 ' + r[1] + ' 敗 ' + r[2] + ' 和</p><button class="btn btn-pink" data-bq="solo">再玩一局</button>' +
      '<div class="st-sub"><button data-bq="close">看棋盤</button><button data-bq="ready">換難度</button></div><div class="st-sub"><button data-bq="hall">回大廳</button></div>');
  }

  /* ---------- 連線 ---------- */
  function showRooms() {
    S.phase = 'ready'; S.page = 'rooms';
    var list = NET.rooms();
    showPanel('<h2>多人遊玩</h2><p>兩個人下棋，其他人可以進來看。</p><div class="st-rooms">' + (list.length ? list.map(function (r) {
      return '<div><span><b>' + BR.esc(r.name) + '</b>' + r.humans + ' 人・' + (r.playing ? '下棋中' : '等人加入') + '</span>' +
        '<button data-bq="join" data-room="' + BR.esc(r.roomId) + '"' + (r.humans >= 8 ? ' disabled' : '') + '>' + (r.humans >= 8 ? '滿了' : r.playing ? '進去看' : '加入') + '</button></div>';
    }).join('') : (BR.linked() ? '<p>現在沒有房間，開一間等家人進來吧。<br>房主的手機要停在房間畫面、不要關螢幕，這裡才看得到。</p>' : '<p><b>連線中，等一下…</b><br>連上後房間會自己出現；等很久都沒有，請把遊戲關掉重開。</p>')) + '</div><button class="btn btn-mint" data-bq="create">開新房間</button><div class="st-sub"><button data-bq="ready">返回</button></div>');
  }
  function onRooms() {
    var list = NET.rooms(), el = $('hall-banqi-meta');
    if (el) el.textContent = list.length ? list.length + ' 間房間・可以加入' : '';
    if (!S.active || S.page !== 'rooms' || S.net) return;
    var sig = JSON.stringify(list.map(function (r) { return [r.roomId, r.name, r.humans, r.playing]; }).concat(BR.linked()));
    if (sig !== S.roomSig) { S.roomSig = sig; showRooms(); }
  }
  function seatsHTML() {
    var st = NET.state, html = '';
    for (var i = 0; i < Math.max(2, st.seats.length); i++) {
      var s = st.seats[i], n = s && st.wins[s.id];
      html += s ? '<div class="' + (s.on ? '' : 'off') + '">' + BR.hostAvatar(BR.avatarSVG(s.avatar, 44), s.id === st.hostId) + '<span>' + BR.esc(s.name) + '</span><small>' +
        (!s.on ? '斷線' : (i < 2 ? '下棋' : '觀戰')) + (n ? '・贏 ' + n + ' 局' : '') + '</small></div>' : '<div class="empty"><span>空位</span></div>';
    }
    return '<div class="st-seats">' + html + '</div>';
  }
  function startHTML(text) {
    var st = NET.state, n = st.seats.filter(function (s) { return s.on; }).length, me = st.seats.map(function (s) { return s.id; }).indexOf(BR.state.clientId);
    if (!NET.isHost()) return '<p class="st-wait">' + (!st.joined ? '正在進房間…' : st.lost ? BR.lostText(st.lost) : '等房主按開始') + '</p>' + backHTML(me);
    return '<button class="btn btn-pink" data-bq="net-start"' + (n < 2 ? ' disabled' : '') + '>' + (n < 2 ? '等家人進來' : text) + '</button>' + backHTML(me) + BR.awakeHint();
  }
  function backHTML(me) { return NET.state.seats.length > 2 && me >= 0 && me < 2 ? '<div class="st-sub"><button data-bq="back">我先觀戰，換下一位</button></div>' : ''; }
  /* 邀請 Muse：跟超級猜一猜／傳情畫意同一套。提示詞講清楚遊戲、房主、房間名稱，Muse 靠房名從大廳加入。 */
  function inviteText() {
    var st = NET.state, host = st.seats.filter(function (x) { return x.id === st.hostId; })[0];
    var hostName = host ? host.name : String(st.roomName || '').replace(/的房間$/, '');
    return '請你進歡樂遊戲館陪玩，當一個玩家。\n' +
      '遊戲：暗棋\n' +
      '房主：' + hostName + '\n' +
      '房間名稱：' + st.roomName + '\n陪玩速度：' + (BR.invitePace && BR.invitePace() === 'serious' ? '🧠 認真' : '⚡ 快速') + '\n\n' +
      '做法：\n' +
      '1. 第一次先把遊戲專案 clone 到你的 workspace：git clone https://github.com/blueair0825-dev/taiwan-mahjong-game（已經有了就 git pull 更新）。\n' +
      '2. 進 taiwan-mahjong-game/tools/muse-player，先 npm install（裝過可跳過），再背景啟動：node bot.js --game banqi --room-name "' + st.roomName + '" --host-name "' + hostName + '" --pace ' + (BR.invitePace ? BR.invitePace() : 'fast') + ' --name "你自己的名字"。\n' +
      '3. 用同資料夾的 cmd.js 操作：node cmd.js wait 等輪到你，看 state 的文字棋盤，自己決定翻棋（cmd move flip <格子>）、走棋或吃棋（cmd move <從> <到>），格子用 a1～d8 座標。細節看 tools/muse-player/BANQI.md。\n' +
      '4. 每一步自己想，不要偷看還沒翻開的棋，也不要把你的想法告訴對手。暗棋兩個人下，前兩位是下棋的人，滿了就先觀戰、下一局再上場。\n' +
      '5. 這次邀請只玩這一間房：房主離開、房間關閉，或這局結束房主不再開下一局，你就離開房間回大廳、結束小程式（node cmd.js leave，然後 quit），不要跟去其他房間，等下一次邀請再進來。房主關房或房間結束時小程式會自己退出，你把 state 裡的原因告訴我即可。\n' +
      '6. 同名房間有兩間時，小程式會驗房主、進最新開的那間；找不到房間它找滿 90 秒會停下來，你把原因告訴我，不要亂進別人的房。這段提示詞如果缺遊戲、房主或房間名稱，先問我重新複製，不要自己猜。';
  }
  function showInvite() {
    S.page = 'invite';
    showPanel('<h2>邀請 Muse</h2><p>複製下面這段，貼到你自己的 Muse 對話框，<br>它就會自己進來這間房陪玩。</p>' +
      (BR.paceHTML ? BR.paceHTML() : '') + '<textarea id="bq-invite-text" class="bq-invite-text" readonly aria-label="邀請 Muse 的提示詞"></textarea>' +
      '<p id="bq-invite-note" class="bq-invite-note"></p>' +
      '<button class="btn btn-pink" data-bq="copy-invite">複製提示詞</button>' +
      '<div class="st-sub"><button data-bq="invite-back">回到房間</button></div>');
    $('bq-invite-text').value = inviteText(); if (BR.bindPace) BR.bindPace(function () { $('bq-invite-text').value = inviteText(); });
  }
  function copyInvite(b) {
    var ta = $('bq-invite-text'), note = $('bq-invite-note'), text = ta.value;
    var done = function () { b.textContent = '已複製，再複製一次'; BR.toast('提示詞複製好了'); if (BR.inviteWait) BR.inviteWait(note, function () { return NET.state.seats.map(function (x) { return x.id; }); }); else note.textContent = '✅ 複製好了，去貼給你的 Muse 吧'; };
    var manual = function () { ta.focus(); ta.select(); ta.setSelectionRange(0, text.length); note.textContent = '自動複製失敗，文字已選好，請長按複製'; };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, function () {
      try { ta.focus(); ta.select(); if (document.execCommand('copy')) done(); else manual(); } catch (e) { manual(); }
    });
    else { try { ta.focus(); ta.select(); if (document.execCommand('copy')) done(); else manual(); } catch (e) { manual(); } }
  }
  function roomSub(over) { return '<div class="st-voice"></div><div class="st-sub"><button data-bq="invite">🤖 邀請 Muse</button>' + (over ? '<button data-bq="close">看棋盤</button>' : '<button data-bq="avatar">換人物</button>') + '<button data-bq="hall">離開房間</button></div>'; }
  function showRoom() { if (BR.seatWatch && NET.state.seats) BR.seatWatch(NET.state.seats); showPanel('<h2>' + BR.esc(NET.state.roomName) + '</h2>' + seatsHTML() + startHTML('開始遊戲') + roomSub()); BR.updateVoiceUI(); }
  function showNetOver() { S.page = 'over'; showPanel(overHTML() + seatsHTML() + startHTML('再玩一局') + roomSub(true)); BR.updateVoiceUI(); }
  function onNet(why) {
    if (!S.active || !S.net) return;
    if (why === 'closed') { S.net = false; NET.leave(); showReady(); return; }
    if (why === 'leave') { leave(); return; } // 在等人的框裡按了離開
    var st = NET.state;
    if (st.phase === 'room') { if (S.page !== 'invite') { S.phase = 'ready'; S.page = 'room'; showRoom(); } return; } // 複製邀請中：不要打斷
    var was = S.phase, newRound = S.round !== st.round;
    S.me = st.me; S.who = st.who; S.round = st.round;
    if (newRound) { S.shown = null; S.sel = -1; clearTimeout(S.endTimer); }
    if (st.phase === 'playing') {
      S.phase = 'playing';
      if (newRound || was !== 'playing') { S.page = ''; hidePanel(); }
      else if (S.page === 'menu' && S.panel && S.boss !== st.hostId) menu(); // 換房主了，選單的字要跟著換
      show(st.v);
      if (newRound && !st.v.ply) { BR.sfx('st-go'); say(S.me < 0 ? '你在觀戰' : st.v.turn === S.me ? '你先翻' : names(st.v.turn).name + ' 先翻'); }
      return;
    }
    S.phase = 'over'; show(st.v);
    if (newRound || was === 'playing') { S.page = ''; hidePanel(); endSoon(showNetOver); }
    else if (S.page === 'over' && S.panel) showNetOver(); // S.page 是 invite 時不打斷複製
  }

  /* ---------- 進出與按鈕 ---------- */
  function open() {
    S.active = true; BR.showScreen('banqi');
    if (!S.cells) buildBoard();
    S.v = E.view(E.newGame(0)); S.me = 0; S.who = [{ name: myName(), avatar: BR.state.avatarId }, AI];
    S.phase = 'ready'; S.net = false; S.shown = null; layout(); draw(); showReady();
  }
  function leave() {
    clearTimeout(S.endTimer); S.thinkNo = (S.thinkNo || 0) + 1; again();
    if (S.net) { S.net = false; NET.leave(); }
    hidePanel(); S.active = false; S.phase = 'ready'; S.page = ''; BR.backToHall();
  }
  function startNet() { S.net = true; S.round = -1; S.shown = null; S.page = 'room'; S.phase = 'ready'; }
  function onAvatarChange() {
    if (!S.active) return;
    if (S.net) NET.updateMe(); else if (S.phase === 'ready') { S.who[0] = { name: myName(), avatar: BR.state.avatarId }; draw(); }
  }
  function onPanel(b) {
    var act = b.dataset.bq, val = b.dataset.v;
    if (act === 'avatar') { BR.openAvatarPicker(); return; }
    if (act === 'music') { BR.toggleMusic(); menu(); return; }
    if (act === 'sfx') { BR.toggleSfx(); menu(); return; }
    BR.ensureAudio(); BR.sfx('click');
    if (act === 'level') { setPref({ level: val }); showReady(); }
    else if (act === 'solo') startSolo();
    else if (act === 'resume') startSolo(savedSolo());
    else if (act === 'resume-net') { startNet(); if (!NET.resume()) showReady(); }
    else if (act === 'rooms') { S.roomSig = ''; showRooms(); }
    else if (act === 'create') { NET.forget(); startNet(); NET.create(); }
    else if (act === 'join') {
      var room = NET.rooms().filter(function (r) { return r.roomId === b.dataset.room; })[0];
      if (!room) { BR.toast('這個房間剛剛關掉了'); showRooms(); } else { startNet(); NET.join(room); }
    }
    else if (act === 'net-start') NET.start();
    else if (act === 'invite') showInvite();
    else if (act === 'copy-invite') copyInvite(b);
    else if (act === 'invite-back') { if (NET.state.phase === 'over') showNetOver(); else { S.page = 'room'; showRoom(); } }
    else if (act === 'back') NET.act('back');
    else if (act === 'close') { S.page = ''; hidePanel(); }
    else if (act === 'ready') showReady();
    else if (act === 'menu') menu();
    else if (act === 'help') help(S.phase === 'playing' ? 'menu' : 'ready');
    else if (act === 'hall') leave();
    else if (act === 'resign') {
      if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = '確定認輸？再按一次'; return; }
      hidePanel();
      if (S.net) NET.act('resign'); else if (S.phase === 'playing' && E.resign(S.g, S.me)) soloChanged();
    }
  }
  function bind() {
    $('btn-enter-banqi').addEventListener('click', function () { BR.ensureAudio(); BR.sfx('click'); open(); });
    $('bq-board').addEventListener('click', function (e) { var c = e.target.closest('[data-i]'); if (c) { BR.ensureAudio(); tap(Number(c.dataset.i)); } });
    $('bq-menu').addEventListener('click', function () { BR.sfx('click'); menu(); });
    $('bq-again').addEventListener('click', function () { BR.ensureAudio(); BR.sfx('click'); restart(); });
    $('bq-hint').addEventListener('click', function () { BR.sfx('click'); hint(); });
    $('bq-stop').addEventListener('click', function () { if (myTurn() && S.v.run >= 0) { BR.sfx('click'); go({ stop: 1 }); } });
    $('bq-abort').addEventListener('click', function () { BR.sfx('click'); NET.act('abort'); });
    $('bq-panel').addEventListener('click', function (e) { var b = e.target.closest('[data-bq]'); if (b) onPanel(b); });
    window.addEventListener('resize', function () { requestAnimationFrame(layout); });
    if (window.ResizeObserver) new ResizeObserver(function () { layout(); }).observe($('banqi'));
    setInterval(function () { if (!S.net) onRooms(); else if (S.active && S.phase === 'playing' && !S.note) { var st = $('bq-status'); if (st) st.textContent = statusText(); } }, 1000); // 房間關掉很久的要從清單拿掉
    NET.state.onChange = onNet; NET.state.onRooms = onRooms;
  }
  bind();
  window.Banqi = { open: open, joinRoom: function (id) { open(); onPanel({ dataset: { bq: 'join', room: id } }); }, back: function (same) { open(); onPanel({ dataset: { bq: same ? 'resume-net' : 'create' } }); }, onAvatarChange: onAvatarChange, debug: function () { return S; }, tap: tap, redraw: draw };
})();
