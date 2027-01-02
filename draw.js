/* 傳情畫意 draw.js — 畫面：選題目、畫圖、猜題、等人、翻本。規則在 draw-engine.js，房間在 draw-net.js，題目在 draw-words.js */
/* 擲骰子抓位的畫面：傳情畫意、超級猜一猜共用。0 骰子在滾、1 停下來看點數、2 照點數排好 */
window.DrawRoll = (function () {
  'use strict';
  var PIPS = [0, [4], [0, 8], [0, 4, 8], [0, 2, 6, 8], [0, 2, 4, 6, 8], [0, 2, 3, 5, 6, 8]];
  function dots(v) { var h = ''; for (var i = 0; i < 9; i++) h += '<u' + (PIPS[v].indexOf(i) >= 0 ? ' class="on"' : '') + '></u>'; return h; }
  function die(v) { return '<i class="dw-die" data-v="' + v + '">' + dots(v) + '</i>'; }
  return {
    step: function (left) { return left > 4500 ? 0 : left > 3500 ? 1 : 2; },
    html: function (st, step, avatar, esc, note, host, tag) { // tag：在頭像下面加牌子（可以不給）
      var who = st.who.map(function (w, i) { return i; });
      if (step < 2) { // 還沒排好：先照進房間的順序站
        var at = function (i) { for (var k = 0; k < st.seats.length; k++) if (st.seats[k].id === st.who[i].id) return k; return 99; };
        who.sort(function (a, b) { return at(a) - at(b); });
      }
      return '<div class="dw-roll s' + step + (who.length < 5 ? ' few' : '') + '"><div class="dw-roll-list">' + who.map(function (i) {
        var d = st.dice[i], w = st.who[i], pic = tag ? tag(avatar(w.avatar, 38), w.id) : avatar(w.avatar, 38);
        return '<div class="' + (i === st.me ? 'me' : '') + (/host-tag/.test(pic) ? ' tagged' : '') + '">' + (step === 2 ? '<em>' + (i + 1) + '</em>' : '') + pic + '<span><b>' + (i === st.me ? '你' : esc(w.name)) + '</b><s>' + (step ? die(d[0]) + die(d[1]) + '<small>' + (d[0] + d[1]) + '點</small>' : die(1) + die(1)) + '</s></span></div>';
      }).join('') + '</div><p>' + (step === 2 ? note : step ? '看看誰的點數最大' : '擲骰子中…') + '</p>' + (host ? '<button type="button" class="dw-soft" data-dw="skip-roll">馬上開始</button>' : '') + '</div>';
    },
    shake: function (box) { [].forEach.call(box.querySelectorAll('.dw-die'), function (e) { var v = 1 + Math.floor(Math.random() * 6); e.dataset.v = v; e.innerHTML = dots(v); }); }
  };
})();
(function () {
  'use strict';
  var ROLL = window.DrawRoll, E = window.DrawEngine, NET = window.DrawNet, BR = window.__drawBridge;
  if (!E || !NET || !BR) return;
  var DRAFT = 'catmj-draw-draft', PAPER = '#ffffff', NAMES = ['黑色', '紅色', '橘色', '黃色', '綠色', '藍色', '紫色', '咖啡色', '橡皮擦'], THICK = ['細', '中', '粗'];
  var S = { active: false, net: false, page: '', mode: '', key: '', ink: [], cur: null, pid: null, color: 0, last: 0, width: 1, auto: '', look: null, seen: '', sec: -1, sel: null, changing: false, myVote: null };
  function $(id) { return document.getElementById(id); }
  function esc(t) { return BR.esc(t); }
  function html(el, h) { if (el._h !== h) { el._h = h; el.innerHTML = h; } }
  function show(id, on) { $(id).classList.toggle('hidden', !on); }

  /* ---------- 畫布 ---------- */
  function line(c, k, s, pts) {
    if (!pts.length) return;
    c.strokeStyle = c.fillStyle = E.COLORS[s[0]]; c.lineCap = c.lineJoin = 'round';
    var w = E.WIDTHS[s[1]] * (s[0] === E.ERASE ? 2.2 : 1) * k; c.lineWidth = w; c.beginPath();
    if (pts.length < 2) { c.arc(pts[0][0] * k, pts[0][1] * k, w / 2, 0, 7); c.fill(); return; }
    c.moveTo(pts[0][0] * k, pts[0][1] * k);
    for (var i = 1; i < pts.length; i++) c.lineTo(pts[i][0] * k, pts[i][1] * k); // 照實連線，不要自作主張修圓：方形的角會不見
    c.stroke();
  }
  function paint() {
    var cv = $('dw-canvas'), c = cv.getContext('2d'), k = cv.width / E.SIZE, ink = S.mode === 'draw' ? S.ink : S.pic || [];
    c.fillStyle = PAPER; c.fillRect(0, 0, cv.width, cv.height);
    ink.forEach(function (s) { if (s[0] === -1) { c.fillStyle = PAPER; c.fillRect(0, 0, cv.width, cv.height); } else line(c, k, s, E.dec(s[2])); });
    if (S.cur) line(c, k, S.cur, S.cur[2]);
  }
  function paintTo(cv, ink) { // 投票縮圖用（照超級猜一猜）
    var c = cv.getContext('2d'); c.fillStyle = PAPER; c.fillRect(0, 0, cv.width, cv.height);
    (ink || []).forEach(function (x) { if (x[0] !== -1) line(c, cv.width / E.SIZE, x, E.dec(x[2])); });
  }
  function lenBadge(n) { // 猜圖左上角字數牌；n 是 0 就收起來。只給字數，不洩漏題目
    S.len = n || 0; var el = $('dw-len'); if (!el) return;
    el.textContent = n ? '題目 ' + n + ' 個字' : ''; el.classList.toggle('hidden', !n);
    $('dw-stage').classList.toggle('has-len', !!n);
  }
  function layout() {
    var box = $('draw'); if (!S.active || !box.clientWidth) return;
    box.classList.toggle('dw-land', box.clientWidth > box.clientHeight * 1.05);
    var st = $('dw-stage'), cv = $('dw-canvas'), side = Math.floor(Math.min(st.clientWidth, st.clientHeight - (S.len ? 46 : 0))); if (side < 20) return;
    var px = Math.round(side * Math.min(2, window.devicePixelRatio || 1));
    cv.style.width = cv.style.height = side + 'px';
    if (cv.width !== px) { cv.width = cv.height = px; paint(); }
  }
  function draft() { try { return JSON.parse(localStorage.getItem(DRAFT)) || {}; } catch (e) { return {}; } }
  function keepDraft() { try { localStorage.setItem(DRAFT, JSON.stringify({ key: S.key, ink: S.ink, text: $('dw-input').value })); } catch (e) {} }

  function spot(e) {
    var r = S.rect; return [Math.max(0, Math.min(999, (e.clientX - r.left) / r.width * E.SIZE)), Math.max(0, Math.min(999, (e.clientY - r.top) / r.height * E.SIZE))];
  }
  function down(e) {
    if (S.mode !== 'draw' || S.pid !== null || S.panel || (e.pointerType === 'mouse' && e.button)) return;
    e.preventDefault(); BR.ensureAudio();
    S.pid = e.pointerId; S.rect = $('dw-canvas').getBoundingClientRect(); S.cur = [S.color, S.width, [spot(e)]];
    try { $('dw-canvas').setPointerCapture(e.pointerId); } catch (x) {}
    var cv = $('dw-canvas'); line(cv.getContext('2d'), cv.width / E.SIZE, S.cur, S.cur[2]);
  }
  function move(e) {
    if (e.pointerId !== S.pid || !S.cur) return;
    e.preventDefault();
    var list = e.getCoalescedEvents ? e.getCoalescedEvents() : [], pts = S.cur[2], cv = $('dw-canvas'), c = cv.getContext('2d'), k = cv.width / E.SIZE;
    if (!list.length) list = [e];
    list.forEach(function (x) {
      var p = spot(x), q = pts[pts.length - 1]; if (Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) < 3) return;
      pts.push(p); line(c, k, S.cur, [q, p]);
    });
  }
  function up(e) { if (e.pointerId === S.pid) finish(); }
  function finish() {
    var s = S.cur; S.pid = null; S.cur = null; if (!s) return;
    S.ink.push([s[0], s[1], E.enc(E.thin(s[2], 1.5))]); paint(); keepDraft(); tools();
  }
  function tools() {
    [].forEach.call($('dw-tools').querySelectorAll('[data-c]'), function (b) { b.setAttribute('aria-pressed', String(Number(b.dataset.c) === S.color)); });
    [].forEach.call($('dw-tools').querySelectorAll('[data-w]'), function (b) { b.setAttribute('aria-pressed', String(Number(b.dataset.w) === S.width)); });
    $('dw-undo').disabled = !S.ink.length; $('dw-clear').disabled = !E.pack(S.ink).length;
  }
  function buildTools() {
    $('dw-colors').innerHTML = E.COLORS.map(function (c, i) {
      return '<button type="button" data-c="' + i + '" aria-label="' + NAMES[i] + '"' + (i === E.ERASE ? ' class="dw-erase">擦' : ' style="background:' + c + '">') + '</button>'; }).join('');
    $('dw-widths').innerHTML = THICK.map(function (t, i) { return '<button type="button" data-w="' + i + '" aria-label="' + t + '"><i style="width:' + [6, 13, 24][i] + 'px;height:' + [6, 13, 24][i] + 'px"></i></button>'; }).join('');
  }

  /* ---------- 這一棒要做什麼 ---------- */
  function book() { return E.bookOf(NET.state.v.n, NET.state.v.step, NET.state.me); }
  function find(b, step) { // 這一棒要看的東西；wait：圖還在路上
    var g = NET.state.v, wait = false;
    var r = E.prompt(b, step, E.word(g, b), function (x, s) { var p = NET.page(x, s); if (!p) wait = true; return wait ? null : p; });
    return wait ? { wait: true } : r || { none: true };
  }
  function king(svg, id) { return BR.hostAvatar(svg, id === NET.state.hostId); } // 「房主」牌子放頭像下面
  function name(i) { return (NET.state.who[i] || {}).name || '？'; }
  function submit(auto) {
    if (S.cur) finish();
    var ok = false;
    if (S.mode === 'draw') {
      var ink = E.pack(S.ink);
      if (!auto && !E.hasInk(ink)) { BR.toast('還沒畫喔'); return; }
      ok = NET.act('submit', { d: ink });
    } else if (S.mode === 'guess') {
      var t = E.cleanText($('dw-input').value);
      if (!auto && !t) { BR.toast('先寫下你猜的'); $('dw-input').focus(); return; }
      $('dw-input').blur(); ok = NET.act('submit', { t: t });
    }
    if (ok) { keepDraft(); if (!auto) BR.sfx('b2-select'); update(); }
  }
  function sendOwn(auto) {
    var el = $('dw-own'), t = el ? E.cleanText(el.value) : '';
    if (!t) { if (!auto) { BR.toast('先寫下你的題目'); el.focus(); } return; }
    if (NET.act('pick', { t: t })) el.blur();
  }
  function tickClock() {
    var th = document.getElementById('dw-think'); if (th && BR.thinkSecs) th.textContent = '已等 ' + BR.thinkSecs(S.thinkKey || '') + ' 秒';
    if (!S.active || !S.net) return;
    var st = NET.state, left = st.deadline ? Math.max(0, Math.ceil((st.deadline - Date.now()) / 1000)) : -1, on = left >= 0 && !NET.rolling() && ['pick', 'play', 'vote', 'vote2'].indexOf(st.phase) >= 0;
    if (on && (S.mode === 'draw' || S.mode === 'guess') && Date.now() >= st.deadline && S.auto !== S.key && !S.wait) { S.auto = S.key; BR.toast('時間到，幫你交出去了'); hidePanel(); submit(true); }
    if (on && S.mode === 'pick' && Date.now() >= st.deadline && S.auto !== S.key) { S.auto = S.key; sendOwn(true); } // 題目打到一半時間到：就用打好的
    if (on && (S.mode === 'vote' || S.mode === 'vote2') && Date.now() >= st.deadline && S.sel && S.myVote !== S.sel && S.auto !== S.key + '/' + S.sel) { S.auto = S.key + '/' + S.sel; BR.toast('時間到，照你選的投出去了'); confirmVote(); } // 選好還沒按確認，時間到照選的投
    var t = on ? String(left) : ''; if (S.sec === t) return; S.sec = t;
    var el = $('dw-time'); el.textContent = on ? '⏰ ' + t : ''; el.classList.toggle('hidden', !on); el.classList.toggle('hot', on && left <= 10);
    if (on && left <= 5 && left > 0 && (S.mode === 'draw' || S.mode === 'guess')) BR.sfx('st-tick');
  }

  /* ---------- 畫面 ---------- */
  function setMode(m) {
    if (S.mode === 'draw' && m !== 'draw' && S.cur) { S.cur = null; S.pid = null; }
    S.mode = m; $('draw').dataset.mode = m; show('dw-left', false);
    show('dw-stage', m === 'draw' || m === 'guess' || m === 'show'); show('dw-tools', m === 'draw'); show('dw-guess', m === 'guess');
    show('dw-body', m === 'pick' || m === 'wait' || m === 'roll' || m === 'vote' || m === 'vote2'); show('dw-show', m === 'show'); if (m !== 'guess') lenBadge(0);
    if (m !== 'show') { show('dw-cap', false); show('dw-ans', false); show('dw-big', false); $('dw-canvas').style.visibility = ''; }
  }
  function task(big, small) { html($('dw-task'), (small ? '<small>' + small + '</small>' : '') + '<b>' + big + '</b>'); }
  function baton() { return '第 ' + (NET.state.v.step + 1) + '／' + NET.state.v.steps + ' 棒'; }
  function update() {
    if (BR.seatWatch && NET.state.seats) BR.seatWatch(NET.state.seats);
    if (!S.active || !S.net) return;
    var st = NET.state, g = st.v; if (!g) return;
    var key = [st.token, st.round, st.phase === 'pick' ? (NET.rolling() ? 'roll' : 'pick') : st.phase === 'play' ? g.step : st.phase].join('/'), fresh = key !== S.key;
    if (fresh) {
      var d = draft(); S.key = key; S.look = null; S.sure = 0; S.sel = null; S.changing = false; S.myVote = null;
      S.cur = null; S.pid = null; S.ink = d.key === key && Array.isArray(d.ink) ? d.ink.filter(function (s) { return s[0] === -1 || E.goodInk([s]); }) : [];
      $('dw-input').value = d.key === key ? d.text || '' : ''; S.pic = null;
      if (st.phase !== 'over') { hidePanel(); if (st.phase === 'pick') window.DrawBoard.close(); } // 下一局開始了，畫廊先收起來
    }
    lostNote();
    if (NET.rolling()) { rollView(); S.sec = -1; tickClock(); return; } S.rolled = -1;
    if (st.phase === 'show' || st.phase === 'over') { showBook(); return; }
    var voting = st.phase === 'vote' || st.phase === 'vote2';
    var mine = st.me >= 0 && !NET.pending() && (!g.done[st.me] || (voting && S.changing)), was = S.mode; S.wait = false;
    if (!mine) { setMode('wait'); waiting(); }
    else if (st.phase === 'vote' || st.phase === 'vote2') {
      var art = st.phase === 'vote2'; setMode(st.phase);
      task(art ? '哪一張畫得最好看？' : '哪一張最好笑？', '點圖選好，再按「就投這張」・不能投自己畫的，最高 +' + E.AWARD + ' 分');
      var pics = g.pics || [], body = $('dw-body'), grid0 = body.querySelector('.sk-grid'), top = grid0 ? grid0.scrollTop : 0;
      html(body, '<div class="vote-wrap"><div class="sk-grid dw-pics">' + pics.map(function (x) {
        var mine = x.by === st.me, sel = x.id === S.sel, cur = S.changing && x.id === S.myVote;
        return '<button type="button" class="sk-thumb' + (sel ? ' sel' : '') + '" data-award="' + x.id + '" aria-pressed="' + sel + '"' + (mine ? ' disabled' : '') + '><span class="sk-pic"><canvas width="240" height="240"></canvas></span><b>' + esc(x.t) + '</b><small>' + esc(name(x.by)) + ' 畫的</small>' + (mine ? '<small class="no">不能投自己</small>' : cur ? '<small class="cur">你目前投這張</small>' : sel ? '<small class="sel">✓ 選這張</small>' : '') + '</button>';
      }).join('') + '</div><div class="vote-bar"><button type="button" data-dw="award-confirm"' + (!S.sel ? ' disabled' : '') + '>' + (!S.sel ? '先選一張圖' : '就投這張') + '</button></div></div>');
      var grid1 = body.querySelector('.sk-grid'); if (grid1 && grid1.scrollTop !== top && !fresh) grid1.scrollTop = top; // 別人投票/圖送到時重畫，不跳回最上面
      [].forEach.call(body.querySelectorAll('[data-award]'), function (b) { var x = pics.filter(function (y) { return y.id === b.dataset.award; })[0], pg = x && NET.page(x.b, x.s); paintTo(b.querySelector('canvas'), pg && pg.d || []); });
    }
    else if (st.phase === 'pick') {
      setMode('pick'); task('選一個題目', '也可以自己出題，不要說出來');
      html($('dw-body'), '<div class="dw-pick"><div class="dw-words">' + g.choices[st.me].map(function (w, i) { return '<button type="button" class="btn btn-pink" data-pick="' + i + '">' + esc(w) + '</button>'; }).join('') + '</div><form class="dw-guess dw-own" autocomplete="off"><input id="dw-own" type="text" maxlength="' + E.TEXT + '" placeholder="自己出題…" aria-label="自己出題" autocomplete="off" enterkeyhint="send"><button type="submit">用這個</button></form></div>');
      if (fresh) $('dw-own').value = '';
    } else {
      var k = E.kind(g.step), p = find(book(), g.step); S.wait = !!p.wait; setMode(k);
      if (k === 'draw') { task(p.wait ? '收題目中…' : esc(p.t), baton() + '・把它畫出來'); tools(); }
      else {
        S.pic = p.d || []; task(p.wait ? '收圖中…' : p.none ? '沒有圖，自己編一個！' : '這是什麼？', baton() + '・寫下你猜的');
        var src = !p.wait && !p.none && p.from >= 0 ? find(book(), p.from) : null;
        lenBadge(src && !src.wait && src.t ? E.textLen(src.t) : 0); // 上一棒畫的那個題目/猜字有幾個字
      }
      $('dw-done').disabled = $('dw-send').disabled = S.wait;
    }
    if (mine) leftLine();
    if (mine && (fresh || was !== S.mode) && !document.hidden) BR.sfx('turn-mine');
    layout(); paint(); S.sec = -1; tickClock();
  }
  /* ---------- 擲骰子抓位（畫面和超級猜一猜共用） ---------- */
  function rollView() {
    var st = NET.state, step = ROLL.step(st.rollEnd - Date.now()), me = st.me, last = step === 2; setMode('roll');
    task(last ? '順序排好了！' : '擲骰子抓位', last && me >= 0 ? '你傳給 ' + esc(name((me + 1) % st.who.length)) : '點數大的排前面');
    html($('dw-body'), ROLL.html(st, step, BR.avatarSVG, esc, '照這個順序傳，最後一位傳給第 1 位', NET.isHost(), king));
    if (step === 0) ROLL.shake($('dw-body'));
    if (S.rolled !== step) { S.rolled = step; if (!document.hidden) BR.sfx(step === 0 ? 'b2-deal' : step === 1 ? 'b2-select' : 'turn-mine'); }
    clearTimeout(S.rollTimer); S.rollTimer = setTimeout(function () { if (S.active && S.net) update(); }, 110);
  }
  /* 還沒好的人：自己還在做也看得到，最後一個才知道大家在等他 */
  function leftLine() {
    var st = NET.state, g = st.v, l = []; if (!g) return;
    st.who.forEach(function (w, i) { if (g.done[i]) return; var a = Array.from(w.name), t = i === st.me ? '你' : esc(a.length > 5 ? a.slice(0, 4).join('') + '…' : w.name) + (NET.online(i) ? '' : '（斷線）'); if (i === st.me) l.unshift(t); else l.push(t); });
    var el = $('dw-left'), word = st.phase === 'pick' ? '選題目' : st.phase === 'vote' || st.phase === 'vote2' ? '投票' : E.kind(g.step) === 'draw' ? '畫好' : '猜';
    html(el, '<b>' + (l.length === 1 && st.me >= 0 && !g.done[st.me] ? '只剩你還沒' + word + '，大家在等你' : '還沒' + word + ' ' + l.length + ' 人：' + l.join('、')) + '</b>'); el.classList.toggle('last', l.length === 1); show('dw-left', l.length > 0);
  }
  function confirmVote() { // 按「就投這張」才送出；改票也是覆寫自己那票
    if (!S.sel) return false;
    if (NET.act('award', { b: S.sel })) { S.myVote = S.sel; S.changing = false; update(); return true; }
    return false;
  }
  function waiting() {
    S.thinkKey = NET.state.round + '/' + NET.state.phase + '/' + (NET.state.v ? NET.state.v.at : ''); if (BR.thinkSecs) BR.thinkSecs(S.thinkKey);
    var st = NET.state, g = st.v, me = st.me, todo = st.who.filter(function (_, i) { return !g.done[i]; }), late = st.deadline && Date.now() >= st.deadline;
    task(me < 0 ? '這一局先看' : NET.pending() ? '送出中…' : st.phase === 'vote' || st.phase === 'vote2' ? '投好了！' : '交出去了！',
      st.phase === 'pick' ? '大家選題目' : st.phase === 'vote' ? '大家選最好笑的圖' : st.phase === 'vote2' ? '大家選畫得最好看的圖' : baton());
    var myPic = (st.phase === 'vote' || st.phase === 'vote2') && me >= 0 && g.done[me] && S.myVote ? (g.pics || []).filter(function (x) { return x.id === S.myVote; })[0] : null;
    html($('dw-body'), '<div class="dw-wait"><p>' + (me < 0 ? '下一局就會跟大家一起玩。' : myPic ? '你投了「' + esc(myPic.t) + '」' + esc(name(myPic.by)) + ' 畫的<br>' : '') + (todo.length ? '還在等 ' + todo.length + ' 個人（' + (BR.paceThink ? BR.paceThink() : '思考中') + '，<span id="dw-think"></span>）' : '換下一棒…') + '</p><div class="dw-people">' + st.who.map(function (w, i) {
      var on = NET.online(i);
      return '<div class="' + (g.done[i] ? 'ok' : on ? '' : 'off') + '">' + king(BR.avatarSVG(w.avatar, 44), w.id) + '<span>' + esc(w.name) + '</span><small>' + (g.done[i] ? '✓ 好了' : !on ? '斷線' : st.phase === 'pick' ? '選題目' : st.phase === 'vote' || st.phase === 'vote2' ? '投票中' : E.kind(g.step) === 'draw' ? '畫圖中' : '思考中') + '</small></div>';
    }).join('') + '</div>' + (me >= 0 && st.phase === 'play' && g.done[me] && todo.length && !late ? '<button type="button" class="dw-soft" data-dw="reopen">✏️ 我要再改一下</button>' : '') +
      (me >= 0 && (st.phase === 'vote' || st.phase === 'vote2') && g.done[me] && todo.length && !late ? '<button type="button" class="dw-soft" data-dw="award-change">改投別張</button>' : '') +
      (NET.isHost() && todo.length ? '<button type="button" class="dw-soft" data-dw="hurry">' + (S.sure ? '再按一次：大家馬上交' : '不等了，進下一棒') + '</button>' : '') + '</div>');
  }

  /* ---------- 翻本 ---------- */
  function showBook() {
    var st = NET.state, g = st.v, pos = st.phase === 'over' ? S.look || (S.look = [0, 0]) : g.pos, b = pos[0], p = pos[1], step = p - 1, mine = st.phase === 'over' || NET.isHost();
    setMode('show');
    task(esc(name(b)) + ' 的本子', '第 ' + (b + 1) + '／' + g.n + ' 本');
    var w = E.word(g, b), cap = '', ans = '', big = '', pic = null, end = p === g.steps, wait = false;
    if (!p) big = '<small>題目是</small><b>' + esc(w) + '</b>';
    else {
      var k = E.kind(step), from = k === 'draw' ? step : -1, now = NET.page(b, step), f = null;
      if (!now) wait = true;
      else if (k === 'draw') { if (now.skip) big = '<b>' + esc(name(E.playerOf(g.n, step, b))) + '</b><small>這張沒畫到 😅</small>'; else pic = now.d; }
      else {
        f = find(b, step); if (f.wait) wait = true; else if (f.d) { pic = f.d; from = f.from; } else big = '<small>沒有圖，用編的</small>';
        ans = '<b>' + esc(name(E.playerOf(g.n, step, b))) + '</b> ' + (now.skip ? '沒有猜' : '猜：<em>' + esc(now.t) + '</em>') + (end ? '<small>原本是「' + esc(w) + '」</small>' : '');
      }
      if (from >= 0 && !wait) { var t = find(b, from); if (!t.wait) cap = '<b>' + esc(name(E.playerOf(g.n, from, b))) + '</b> 畫「' + esc(t.t) + '」'; }
      if (wait) { big = '<small>收圖中…</small>'; cap = ans = ''; }
    }
    S.pic = pic; html($('dw-cap'), cap); html($('dw-ans'), ans); html($('dw-big'), big);
    show('dw-cap', true); show('dw-ans', true); show('dw-big', !!big); $('dw-canvas').style.visibility = big ? 'hidden' : '';
    votes(st, g, end || p ? step : -1, wait);
    show('dw-prev', mine); show('dw-next', mine); show('dw-host', !mine);
    $('dw-prev').disabled = !E.turn(pos, -1, g.n); var left = wait ? [] : NET.unvoted();
    var last = !E.turn(pos, 1, g.n); $('dw-next').textContent = last ? (st.phase === 'over' ? '回結果' : '看完了') : end ? '下一本 ▶' : '下一頁 ▶';
    if (left.length) $('dw-next').textContent = '等 ' + left.length + ' 人評分'; $('dw-next').disabled = !!left.length; $('dw-show').classList.toggle('wait', !!left.length); $('dw-host').textContent = left.length ? '等大家評分' : '房主翻頁，大家一起看';
    var at = pos.join() + st.phase + st.round + wait;
    if (at !== S.seen) { S.seen = at; if (!wait) BR.sfx(end ? 'b2-win' : 'st-flip'); }
    layout(); paint(); S.sec = -1; tickClock();
    if (st.phase === 'over' && !S.panel && !S.browse) showOver();
    else if (st.phase === 'over' && S.page === 'over') showOver();
  }
  /* 猜對了沒：畫的、猜的不能投，其他玩家投。看完再翻（over）就不投了 */
  function votes(st, g, step, wait) {
    var j = st.phase === 'show' && !wait && g.now, h = '';
    if (j && Array.isArray(j.by)) {
      var can = st.me >= 0 && j.by.indexOf(st.me) < 0, my = can && j.votes ? j.votes[st.me] : 0, yes = j.yes | 0, no = j.no | 0;
      h = can ? '<button type="button" data-y="1" aria-pressed="' + (my === 1) + '">⭕ 猜對' + (yes ? ' ' + yes : '') + '</button><button type="button" data-y="-1" aria-pressed="' + (my === -1) + '">❌ 沒猜對' + (no ? ' ' + no : '') + '</button>' : '';
      h += '<span class="' + (j.ok ? 'yes' : '') + '">' + (j.ok ? '兩人各 +1 分' : can ? '不得分' : yes + no ? '不得分' : '等大家評分') + '</span>';
      var left = NET.unvoted(), me = left.indexOf(st.me) >= 0; // 誰還沒選，大家都看得到
      h += '<p class="' + (left.length ? me ? 'me' : '' : 'all') + '">' + (left.length ? '還沒選：' + (me ? ['你'] : []).concat(left.filter(function (i) { return i !== st.me; }).map(function (i) { var t = Array.from(name(i)); return esc(t.length > 5 ? t.slice(0, 4).join('') + '…' : t.join('')); })).join('、') : j.by.length < st.who.length ? '✓ 大家都選好了' : '') + '</p>';
    }
    html($('dw-vote'), h); show('dw-vote', !!h);
  }
  function flip(dir) {
    var st = NET.state;
    if (st.phase !== 'over') { NET.turn(dir); return; }
    var p = E.turn(S.look, dir, st.v.n); if (p) { S.look = p; showBook(); } else if (dir > 0) { S.browse = false; showOver(); }
  }
  function onEmo(list) {
    if (!S.active || S.mode !== 'show') return;
    list.forEach(function (e, i) {
      var el = document.createElement('i'); el.textContent = e; el.style.left = 8 + Math.random() * 76 + '%'; el.style.animationDelay = i * 0.12 + 's';
      $('dw-emos').appendChild(el); setTimeout(function () { el.remove(); }, 2600 + i * 120);
    });
  }

  /* ---------- 面板 ---------- */
  function showPanel(h) {
    var bar = $('voice-bar-draw'), p = $('dw-panel'); $('dw-voice-home').appendChild(bar); // 語音列只有一份，先收好再換畫面
    p.innerHTML = '<div class="st-card">' + h + '</div>';
    var slot = p.querySelector('.st-voice'); if (slot) slot.appendChild(bar);
    p.classList.remove('hidden'); S.panel = true; BR.updateVoiceUI();
  }
  function hidePanel() { $('dw-voice-home').appendChild($('voice-bar-draw')); $('dw-panel').classList.add('hidden'); S.panel = false; S.page = ''; }
  function showReady() { showRooms(); }
  function showRooms() {
    S.page = 'rooms'; S.net = false;
    var list = NET.rooms(), back = NET.saved() ? '<button class="btn btn-mint" data-dw="resume">▶ 回到剛剛的房間</button>' : NET.savedGuest() ? '<button class="btn btn-mint" data-dw="rejoin">▶ 回到剛剛的房間</button>' : '';
    showPanel('<h2>傳情畫意</h2><p>畫圖傳給下一位猜，看題目怎麼歪掉。<br>每個人用自己的手機，' + E.MIN + '～' + E.MAX + ' 人。</p>' + back + '<div class="st-rooms">' + (list.length ? list.map(function (r) {
      return '<div><span><b>' + esc(r.name) + '</b>' + r.humans + ' 人・' + (r.playing ? '玩到一半' : '等人加入') + '</span>' +
        '<button data-dw="join" data-room="' + esc(r.roomId) + '"' + (r.humans >= E.MAX ? ' disabled' : '') + '>' + (r.humans >= E.MAX ? '滿了' : r.playing ? '進去看' : '加入') + '</button></div>';
    }).join('') : '<p>現在沒有房間，開一間等家人進來吧。</p>') + '</div><button class="btn btn-mint" data-dw="create">開新房間</button>' +
      '<div class="st-sub"><button data-dw="help">玩法說明</button><button data-dw="avatar">換人物</button></div><div class="st-sub"><button data-dw="gallery">🎨 畫廊</button><button data-dw="hall">回大廳</button></div>');
  }
  function onRooms() {
    var list = NET.rooms(), el = $('hall-draw-meta');
    if (el) el.textContent = list.length ? list.length + ' 間房間・可以加入' : '';
    if (!S.active || S.page !== 'rooms' || S.net) return;
    var sig = JSON.stringify(list.map(function (r) { return [r.roomId, r.name, r.humans, r.playing]; }));
    if (sig !== S.roomSig) { S.roomSig = sig; showRooms(); }
  }
  function help() {
    S.page = 'help';
    showPanel('<h2>玩法說明</h2><div class="st-help dw-help"><p><b>抓位：</b>每一局先擲骰子，點數大的排前面，照順序傳。</p><p><b>1.</b> 每人有一本，先選一個題目，或<b>自己出題</b>，不要說出來。</p><p><b>2.</b> 照題目畫圖，傳給下一位。</p><p><b>3.</b> 下一位只看得到圖，寫下他猜的。</p>' +
      '<p><b>4.</b> 再下一位只看得到字，照著畫。就這樣一直傳。</p><p><b>5.</b> 最後一起翻本子，看題目怎麼歪掉。</p><p><b>計分：</b>猜中他畫的東西，<b>猜的人和畫的人各得 1 分</b>。翻本時由其他人按「猜對／沒猜對」，都按完才能翻頁；平手，字一樣才算對。</p>' +
       '<p><b>6.</b> 翻完把大家的畫全部列出來，先投<b>哪一張最好笑</b>、下一頁再投<b>哪一張畫得最好看</b>，每獎一人一票、不能投自己畫的，點圖選好再按「就投這張」，投完大家還沒投完前可以改投別張，最高票的圖作者各 +1 分。猜圖時左上角會告訴你題目有幾個字。</p>' +
      '<p>圖裡<b>不要寫字</b>。單數人玩的時候，題目會直接給下一位畫。</p></div><button class="btn btn-pink" data-dw="' + (S.net ? 'menu' : 'rooms') + '">知道了</button>');
  }
  function menu() {
    var st = NET.state, busy = NET.isHost() && ['pick', 'play', 'vote', 'vote2'].indexOf(st.phase) >= 0, slow = NET.isHost() && NET.unvoted().length; S.page = 'menu'; S.boss = st.hostId;
    showPanel('<h2>選單</h2>' + BR.hostLine(st) + '<button class="btn btn-pink" data-dw="close">繼續玩</button><div class="st-voice"></div>' +
      '<div class="st-sub"><button data-dw="music">音樂：' + (BR.state.musicOn ? '開' : '關') + '</button><button data-dw="sfx">音效：' + (BR.state.sfxOn ? '開' : '關') + '</button></div>' +
      (busy ? '<div class="st-sub"><button data-dw="hurry-menu">不等了，大家馬上交</button></div>' : '') +
      (slow ? '<div class="st-sub"><button data-dw="skip-vote">不等評分了，直接翻頁</button></div>' : '') +
      '<div class="st-sub"><button data-dw="help">玩法說明</button><button data-dw="leave">' + (NET.isHost() ? BR.hasOthers(st) ? '離開（換別人當房主）' : '關閉房間' : '離開房間') + '</button></div>');
  }
  function seatsHTML() {
    var st = NET.state, h = '';
    for (var i = 0; i < Math.max(E.MIN, st.seats.length); i++) {
      var s = st.seats[i];
      h += s ? '<div class="' + (s.on ? '' : 'off') + '">' + king(BR.avatarSVG(s.avatar, 40), s.id) + '<span>' + esc(s.name) + '</span><small>' + (!s.on ? '斷線' : '準備好了') + '</small></div>' : '<div class="empty"><span>空位</span></div>';
    }
    return '<div class="st-seats dw-seats">' + h + '</div>';
  }
  function scoreHTML() { // 結算：這局分數由高到低，下面是這個房間的累計
    var st = NET.state, sc = st.v.score, list = st.who.map(function (w, i) { return { w: w, n: sc[i] | 0, on: NET.online(i) }; }), top = Math.max.apply(null, sc.map(function (x) { return x | 0; }));
    list.sort(function (a, b) { return b.n - a.n; });
    var win = list.filter(function (x) { return x.n === top; }).map(function (x) { return esc(x.w.name); });
    var late = st.seats.filter(function (s) { return !st.who.some(function (w) { return w.id === s.id; }); });
    var one = function (icon, label, list) { return list && list.length ? '<p class="sk-fun">' + icon + ' ' + label + '：<b>' + list.map(function (x) { return '「' + esc(x.t) + '」' + esc(name(x.by)) + ' 畫的'; }).join('、') + '</b>（' + list[0].v + ' 票）+' + E.AWARD + ' 分</p>' : ''; };
    return '<p class="dw-win">' + (top ? '🏆 ' + win.join('、') + '　' + top + ' 分' : '這局沒有人得分') + '</p>' + one('🏅', '最好笑', st.v.funPics) + one('🎨', '畫得最好看', st.v.artPics) + '<div class="st-seats dw-seats">' + list.map(function (x) {
      return '<div class="' + (top && x.n === top ? 'win' : '') + (x.on ? '' : ' off') + '">' + king(BR.avatarSVG(x.w.avatar, 40), x.w.id) + '<span>' + esc(x.w.name) + '</span><b>' + x.n + ' 分</b><small>' + (x.on ? '累計 ' + (st.total[x.w.id] | 0) : '離開了') + '</small></div>';
    }).join('') + late.map(function (s) { return '<div>' + king(BR.avatarSVG(s.avatar, 40), s.id) + '<span>' + esc(s.name) + '</span><small>下一局加入</small></div>'; }).join('') + '</div>';
  }
  function startHTML(text) {
    var st = NET.state, n = st.seats.filter(function (s) { return s.on; }).length;
    if (!NET.isHost()) return '<p>時間：<b>' + E.TIMES[st.time].name + '</b></p><p class="st-wait">' + (!st.joined ? '正在進房間…' : st.lost ? BR.lostText(st.lost) : '等房主按開始') + '</p>';
    return '<div class="st-choices dw-time">' + Object.keys(E.TIMES).map(function (k) {
      var t = E.TIMES[k]; return '<button data-dw="time" data-v="' + k + '" aria-pressed="' + (st.time === k) + '">' + t.name + '<small>' + (t.draw ? '畫 ' + t.draw + ' 秒' : '慢慢畫') + '</small></button>'; }).join('') + '</div>' +
      '<button class="btn btn-pink" data-dw="start"' + (n < E.MIN ? ' disabled' : '') + '>' + (n < E.MIN ? '還差 ' + (E.MIN - n) + ' 個人' : text) + '</button>' + BR.awakeHint();
  }

  /* 邀請 Muse：跟超級猜一猜同一套。提示詞講清楚遊戲、房主、房間名稱，Muse 靠房名從大廳加入。 */
  function inviteText() {
    var st = NET.state, host = st.seats.filter(function (x) { return x.id === st.hostId; })[0];
    var hostName = host ? host.name : String(st.roomName || '').replace(/的房間$/, '');
    return '請你進歡樂遊戲館陪玩，當一個玩家。\n' +
      '遊戲：傳情畫意\n' +
      '房主：' + hostName + '\n' +
      '房間名稱：' + st.roomName + '\n陪玩速度：' + (BR.invitePace && BR.invitePace() === 'serious' ? '🧠 認真' : '⚡ 快速') + '\n\n' +
      '做法：\n' +
      '1. 第一次先把遊戲專案 clone 到你的 workspace：git clone https://github.com/blueair0825-dev/taiwan-mahjong-game（已經有了就 git pull 更新）。\n' +
      '2. 進 taiwan-mahjong-game/tools/muse-player，先 npm install（裝過可跳過），再背景啟動：node bot.js --game draw --room-name "' + st.roomName + '" --host-name "' + hostName + '" --pace ' + (BR.invitePace ? BR.invitePace() : 'fast') + ' --name "你自己的名字"。\n' +
      '3. 用同資料夾的 cmd.js 操作：node cmd.js wait 等需要你動作，再照提示選題（pick）或自己出題（own）、照題目或上一棒猜的字畫圖（preview 先看預覽再 draw）、看圖寫下你猜的（看 state 的 imagePng 再 guess）、翻本時評分（vote yes 或 vote no）、最後兩獎投票（vote <圖編號> 投兩次：先最好笑的圖、再畫得最好看的圖，不能投自己畫的）。細節看 tools/muse-player/DRAW.md。\n' +
      '4. 選題、畫圖、猜圖、評分都自己決定，不要把你的題目告訴任何人，圖裡不要寫字。\n' +
      '5. 這次邀請只玩這一間房：房主離開、房間關閉，或這局結束房主不再開下一局，你就離開房間回大廳、結束小程式（node cmd.js leave，然後 quit），不要跟去其他房間，等下一次邀請再進來。房主關房或房間結束時小程式會自己退出，你把 state 裡的原因告訴我即可。\n' +
      '6. 同名房間有兩間時，小程式會驗房主、進最新開的那間；找不到房間它找滿 90 秒會停下來，你把原因告訴我，不要亂進別人的房。這段提示詞如果缺遊戲、房主或房間名稱，先問我重新複製，不要自己猜。';
  }
  function showInvite() {
    S.page = 'invite';
    showPanel('<h2>邀請 Muse</h2><p>複製下面這段，貼到你自己的 Muse 對話框，<br>它就會自己進來這間房陪玩。</p>' +
      (BR.paceHTML ? BR.paceHTML() : '') + '<textarea id="dw-invite-text" class="dw-invite-text" readonly aria-label="邀請 Muse 的提示詞"></textarea>' +
      '<p id="dw-invite-note" class="dw-invite-note"></p>' +
      '<button class="btn btn-pink" data-dw="copy-invite">複製提示詞</button>' +
      '<div class="st-sub"><button data-dw="back">回到房間</button></div>');
    $('dw-invite-text').value = inviteText(); if (BR.bindPace) BR.bindPace(function () { $('dw-invite-text').value = inviteText(); });
  }
  function copyInvite(b) {
    var ta = $('dw-invite-text'), note = $('dw-invite-note'), text = ta.value;
    var done = function () { b.textContent = '已複製，再複製一次'; BR.toast('提示詞複製好了'); if (BR.inviteWait) BR.inviteWait(note, function () { return NET.state.seats.map(function (x) { return x.id; }); }); else note.textContent = '✅ 複製好了，去貼給你的 Muse 吧'; };
    var manual = function () { ta.focus(); ta.select(); ta.setSelectionRange(0, text.length); note.textContent = '自動複製失敗，文字已選好，請長按複製'; };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, function () {
      try { ta.focus(); ta.select(); if (document.execCommand('copy')) done(); else manual(); } catch (e) { manual(); }
    });
    else { try { ta.focus(); ta.select(); if (document.execCommand('copy')) done(); else manual(); } catch (e) { manual(); } }
  }
  function inviteBtn() { return '<button data-dw="invite">🤖 邀請 Muse</button>'; }
  function showRoom() { if (BR.seatWatch && NET.state.seats) BR.seatWatch(NET.state.seats);
    S.page = 'room'; showPanel('<h2>' + esc(NET.state.roomName) + '</h2>' + seatsHTML() + startHTML('開始遊戲') + '<div class="st-voice"></div><div class="st-sub">' + inviteBtn() + '<button data-dw="avatar">換人物</button><button data-dw="hall">離開房間</button></div>');
  }
  function showOver() {
    S.page = 'over'; showPanel('<h2>🎨 全部看完了！</h2>' + scoreHTML() + startHTML('再玩一局') + '<button class="btn btn-blue" data-dw="look">再看一次本子</button><div class="st-voice"></div><div class="st-sub">' + inviteBtn() + '<button data-dw="gallery">🎨 畫廊</button><button data-dw="hall">離開房間</button></div>');
  }
  function onNet(why) {
    if (!S.active || !S.net) return;
    if (why === 'closed') { S.net = false; NET.leave(); idle(); showRooms(); return; }
    if (why === 'leave') { leave(); return; } // 等房主時，在框裡按了離開
    var st = NET.state;
    if (st.phase === 'room') { if (S.page !== 'invite') showRoom(); return; } // 複製邀請中：不要打斷
    if (S.page === 'invite' && st.phase === 'over') return; // 結算畫面複製邀請中，不要打斷
    if (why === 'page' && S.mode === 'draw' && !S.wait) return; // 別人的圖到了，不要打擾正在畫的人
    if (st.phase !== 'over') S.browse = false;
    if (S.panel && S.page === 'menu' && S.boss !== st.hostId) menu(); // 換房主了，選單的字跟著換
    update();
  }

  /* ---------- 進出與按鈕 ---------- */
  function idle() { S.key = S.seen = ''; S.ink = []; S.pic = null; S.look = null; S.browse = false; setMode('wait'); html($('dw-task'), '<b>傳情畫意</b>'); html($('dw-body'), ''); show('dw-time', false); lostNote(); }
  function lostNote() { var l = NET.state.mode && NET.state.lost, t = $('dw-task'); if (l) t.dataset.lost = BR.lostText(l); else delete t.dataset.lost; } // 斷線提示換掉最上面那行小字，不多佔位置
  function open() { S.active = true; BR.showScreen('draw'); idle(); S.roomSig = ''; showRooms(); layout(); }
  function leave() {
    if (S.net) { S.net = false; NET.leave(); }
    hidePanel(); idle(); S.active = false; BR.backToHall();
  }
  function startNet() { S.net = true; S.page = 'room'; idle(); }
  function onAvatarChange() { if (S.active && S.net) NET.updateMe(); }
  function sure(b, text) { if (b.dataset.sure) return true; b.dataset.sure = '1'; b.textContent = text; return false; }
  function goBack() { S.page = ''; if (!S.net) showRooms(); else if (NET.state.phase === 'over') showOver(); else showRoom(); }
  function onPanel(b) {
    var act = b.dataset.dw;
    if (act === 'avatar') { BR.openAvatarPicker(); return; }
    if (act === 'music') { BR.toggleMusic(); menu(); return; }
    if (act === 'sfx') { BR.toggleSfx(); menu(); return; }
    BR.ensureAudio(); BR.sfx('click');
    if (act === 'create') { startNet(); NET.create(); }
    else if (act === 'join' || act === 'rejoin') {
      var old = act === 'rejoin' && NET.savedGuest(), room = NET.rooms().filter(function (r) { return r.roomId === (old ? old.roomId : b.dataset.room); })[0] || old;
      if (!room) { BR.toast('這個房間剛剛關掉了'); showRooms(); } else { startNet(); NET.join(room); }
    }
    else if (act === 'resume') { startNet(); if (!NET.resume()) showRooms(); }
    else if (act === 'time') NET.setTime(b.dataset.v);
    else if (act === 'start') NET.start();
    else if (act === 'invite') showInvite();
    else if (act === 'copy-invite') copyInvite(b);
    else if (act === 'back') goBack();
    else if (act === 'gallery') window.DrawBoard.open();
    else if (act === 'look') { S.browse = true; S.look = [0, 0]; hidePanel(); showBook(); }
    else if (act === 'close') { hidePanel(); if (NET.state.phase === 'over') showOver(); }
    else if (act === 'menu') menu();
    else if (act === 'rooms') showRooms();
    else if (act === 'help') help();
    else if (act === 'hurry-menu') { if (sure(b, '確定？再按一次')) { hidePanel(); NET.hurry(); } }
    else if (act === 'skip-vote') { hidePanel(); NET.turn(1, true); }
    else if (act === 'leave') { if (sure(b, NET.isHost() ? (BR.hasOthers(NET.state) ? '會換別人當房主，再按一次' : '房間會關掉，再按一次') : '確定離開？再按一次')) leave(); }
    else if (act === 'hall') leave();
  }
  function onBody(e) {
    var b = e.target.closest('[data-pick],[data-award],[data-dw]'); if (!b) return;
    BR.ensureAudio(); BR.sfx('click');
    if (b.dataset.dw === 'skip-roll') NET.skipRoll();
    else if (b.dataset.dw === 'award-confirm') confirmVote();
    else if (b.dataset.dw === 'award-change') { S.changing = true; S.sel = S.myVote; update(); }
    else if (b.dataset.award) { S.sel = b.dataset.award; update(); } // 先選中，按「就投這張」才送出
    else if (b.dataset.pick) NET.act('pick', { c: Number(b.dataset.pick) });
    else if (b.dataset.dw === 'reopen') NET.act('reopen');
    else if (b.dataset.dw === 'hurry') {
      if (S.sure) { S.sure = 0; NET.hurry(); return; }
      S.sure = 1; update(); clearTimeout(S.sureTimer); S.sureTimer = setTimeout(function () { S.sure = 0; if (S.mode === 'wait') update(); }, 4000);
    }
  }
  function bind() {
    buildTools();
    var len = document.createElement('div'); len.id = 'dw-len'; len.className = 'dw-len hidden'; $('dw-stage').appendChild(len);
    $('btn-enter-draw').addEventListener('click', function () { BR.ensureAudio(); BR.sfx('click'); open(); });
    var cv = $('dw-canvas');
    cv.addEventListener('pointerdown', down); cv.addEventListener('pointermove', move); cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    ['touchstart', 'touchmove'].forEach(function (t) { $('dw-stage').addEventListener(t, function (e) { if (S.mode === 'draw' && e.cancelable) e.preventDefault(); }, { passive: false }); }); // 畫的時候整頁不要跟著滑
    $('dw-tools').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b || S.mode !== 'draw') return;
      if (b.dataset.c) S.color = Number(b.dataset.c);
      else if (b.dataset.w) S.width = Number(b.dataset.w);
      else if (b.id === 'dw-undo') { S.ink.pop(); paint(); keepDraft(); }
      else if (b.id === 'dw-clear') { S.ink.push([-1, 0, '']); paint(); keepDraft(); BR.toast('清掉了，按「復原」可以救回來'); }
      else if (b.id === 'dw-done') { submit(); return; }
      BR.sfx('b2-deselect'); tools();
    });
    $('dw-guess').addEventListener('submit', function (e) { e.preventDefault(); BR.ensureAudio(); if (!S.wait) submit(); });
    $('dw-input').addEventListener('input', keepDraft);
    $('draw').addEventListener('focusout', function () { setTimeout(function () { window.scrollTo(0, 0); }, 60); }); // iPhone 收起鍵盤後畫面會停在被推上去的位置
    $('dw-body').addEventListener('click', onBody);
    $('dw-body').addEventListener('submit', function (e) { e.preventDefault(); BR.ensureAudio(); BR.sfx('click'); sendOwn(); });
    $('dw-prev').addEventListener('click', function () { flip(-1); }); $('dw-next').addEventListener('click', function () { flip(1); });
    $('dw-react').innerHTML = NET.EMOS.map(function (e, i) { return '<button type="button" data-e="' + i + '" aria-label="表情">' + e + '</button>'; }).join('');
    $('dw-react').addEventListener('click', function (e) {
      var b = e.target.closest('[data-e]'), now = Date.now(); if (!b || now - (S.emoAt || 0) < 600) return;
      S.emoAt = now; onEmo([NET.EMOS[b.dataset.e]]); NET.act('emo', { e: Number(b.dataset.e) });
    });
    $('dw-vote').addEventListener('click', function (e) {
      var b = e.target.closest('[data-y]'), g = NET.state.v; if (!b || !g) return;
      BR.ensureAudio(); BR.sfx('b2-select'); NET.act('vote', { b: g.pos[0], s: g.pos[1] - 1, y: Number(b.dataset.y) });
    });
    $('dw-menu').addEventListener('click', function () { BR.sfx('click'); if (S.cur) finish(); if (NET.state.phase === 'over') { S.browse = false; showOver(); } else menu(); });
    $('dw-panel').addEventListener('click', function (e) { var b = e.target.closest('[data-dw]'); if (b) onPanel(b); });
    window.addEventListener('resize', function () { requestAnimationFrame(layout); });
    if (window.ResizeObserver) { var ro = new ResizeObserver(function () { layout(); }); ro.observe($('draw')); ro.observe($('dw-stage')); }
    setInterval(function () { if (!S.net) onRooms(); }, 5000); // 房間關掉很久的要從清單拿掉
    setInterval(tickClock, 250);
    NET.state.onChange = onNet; NET.state.onRooms = onRooms; NET.state.onEmo = onEmo;
  }
  bind();
  window.DrawGame = { open: open, joinRoom: function (id) { open(); onPanel({ dataset: { dw: 'join', room: id } }); }, back: function (same) { open(); onPanel({ dataset: { dw: same ? 'resume' : 'create' } }); }, onAvatarChange: onAvatarChange, debug: function () { return S; } };
})();
