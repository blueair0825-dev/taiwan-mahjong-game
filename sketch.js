/* 超級猜一猜 sketch.js — 畫面：選題目、畫圖、大家猜、畫的人評分、公布。規則在 sketch-engine.js，房間在 sketch-net.js。
   畫布和工具跟 draw.js 一樣，class 共用 draw.css，id 用 sk- 開頭 */
(function () {
  'use strict';
  var ROLL = window.DrawRoll, E = window.SketchEngine, NET = window.SketchNet, BR = window.__sketchBridge, THEMES = window.SketchThemes;
  if (!E || !NET || !BR) return;
  var DRAFT = 'catmj-sketch-draft', PAPER = '#ffffff', NAMES = ['黑色', '紅色', '橘色', '黃色', '綠色', '藍色', '紫色', '咖啡色', '橡皮擦'], THICK = ['細', '中', '粗'];
  var S = { active: false, net: false, page: '', mode: '', key: '', ink: [], cur: null, pid: null, color: 0, last: 0, width: 1, auto: '', look: 0, marks: [], seen: '', sec: -1, sel: null, changing: false, myVote: null };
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
    if ($('sk-canvas')._play) return; // 正在重播
    var cv = $('sk-canvas'), c = cv.getContext('2d'), k = cv.width / E.SIZE, ink = S.mode === 'draw' ? S.ink : S.pic || [];
    c.fillStyle = PAPER; c.fillRect(0, 0, cv.width, cv.height);
    ink.forEach(function (s) { if (s[0] === -1) { c.fillStyle = PAPER; c.fillRect(0, 0, cv.width, cv.height); } else line(c, k, s, E.dec(s[2])); });
    if (S.cur) line(c, k, S.cur, S.cur[2]);
  }
  /* 重播：照原本的筆順重畫一次，長的圖畫快一點，2～6 秒畫完。cv._play 是正在播 */
  function stop(cv) { clearTimeout(cv._play); cv._play = 0; }
  function play(cv, ink, end) {
    paintTo(cv, []); var c = cv.getContext('2d'), k = cv.width / E.SIZE, t0 = Date.now(), total = 0, at = 0, i = 0, p = 1, used = 0;
    var list = ink.map(function (s) { var pts = E.dec(s[2]), n = 80; for (var j = 1; j < pts.length; j++) n += far(pts[j - 1], pts[j]); total += n; return [s, pts]; }), ms = Math.max(2000, Math.min(6000, total / 1.5));
    function step() {
      cv._play = 0; if (!cv.isConnected) return;
      var want = total * Math.min(1, (Date.now() - t0) / ms);
      while (i < list.length && at < want) {
        var s = list[i][0], pts = list[i][1], a = pts[p - 1], b = pts[p];
        if (p === 1 && !used) line(c, k, s, [a]);
        if (!b) { at += 80; i++; p = 1; used = 0; continue; } // 換下一筆，停一下
        var d = far(a, b), go = Math.min(d - used, want - at), q = function (x) { return d ? [a[0] + (b[0] - a[0]) * x / d, a[1] + (b[1] - a[1]) * x / d] : b; };
        line(c, k, s, [q(used), q(used + go)]); used += go; at += go; if (used >= d - 0.01) { p++; used = 0; if (p < pts.length) continue; }
      }
      if (Date.now() - t0 < ms) cv._play = setTimeout(step, 33); else { paintTo(cv, ink); if (end) end(); }
    }
    cv._play = setTimeout(step, 33);
  }
  function far(a, b) { var x = a[0] - b[0], y = a[1] - b[1]; return Math.sqrt(x * x + y * y); }
  function paintTo(cv, ink) { // 投票、畫廊用
    stop(cv); var c = cv.getContext('2d'); c.fillStyle = PAPER; c.fillRect(0, 0, cv.width, cv.height);
    ink.forEach(function (s) { line(c, cv.width / E.SIZE, s, E.dec(s[2])); });
  }
  function lenBadge(n) { // 猜圖左上角字數牌；n 是 0 就收起來。只給字數，不洩漏題目
    S.len = n || 0; var el = $('sk-len'); if (!el) return;
    el.textContent = n ? '題目 ' + n + ' 個字' : ''; el.classList.toggle('hidden', !n);
    $('sk-stage').classList.toggle('has-len', !!n);
  }
  function layout() {
    var box = $('sketch'); if (!S.active || !box.clientWidth) return;
    box.classList.toggle('dw-land', box.clientWidth > box.clientHeight * 1.05);
    var st = $('sk-stage'), cv = $('sk-canvas'), side = Math.floor(Math.min(st.clientWidth, st.clientHeight - (S.len ? 46 : 0))); if (side < 20) return;
    var px = Math.round(side * Math.min(2, window.devicePixelRatio || 1));
    cv.style.width = cv.style.height = side + 'px';
    if (cv.width !== px) { var on = cv._play; stop(cv); cv.width = cv.height = px; if (on && S.pic) play(cv, S.pic); else paint(); }
  }
  function draft() { try { return JSON.parse(localStorage.getItem(DRAFT)) || {}; } catch (e) { return {}; } }
  function keepDraft() { try { localStorage.setItem(DRAFT, JSON.stringify({ key: S.key, ink: S.ink, text: $('sk-input').value })); } catch (e) {} }

  function spot(e) {
    var r = S.rect; return [Math.max(0, Math.min(999, (e.clientX - r.left) / r.width * E.SIZE)), Math.max(0, Math.min(999, (e.clientY - r.top) / r.height * E.SIZE))];
  }
  function down(e) {
    if (S.mode !== 'draw' || S.pid !== null || S.panel || (e.pointerType === 'mouse' && e.button)) return;
    e.preventDefault(); BR.ensureAudio();
    S.pid = e.pointerId; S.rect = $('sk-canvas').getBoundingClientRect(); S.cur = [S.color, S.width, [spot(e)]];
    try { $('sk-canvas').setPointerCapture(e.pointerId); } catch (x) {}
    var cv = $('sk-canvas'); line(cv.getContext('2d'), cv.width / E.SIZE, S.cur, S.cur[2]);
  }
  function move(e) {
    if (e.pointerId !== S.pid || !S.cur) return;
    e.preventDefault();
    var list = e.getCoalescedEvents ? e.getCoalescedEvents() : [], pts = S.cur[2], cv = $('sk-canvas'), c = cv.getContext('2d'), k = cv.width / E.SIZE;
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
    [].forEach.call($('sk-tools').querySelectorAll('[data-c]'), function (b) { b.setAttribute('aria-pressed', String(Number(b.dataset.c) === S.color)); });
    [].forEach.call($('sk-tools').querySelectorAll('[data-w]'), function (b) { b.setAttribute('aria-pressed', String(Number(b.dataset.w) === S.width)); });
    $('sk-undo').disabled = !S.ink.length; $('sk-clear').disabled = !E.pack(S.ink).length;
  }
  function buildTools() {
    $('sk-colors').innerHTML = E.COLORS.map(function (c, i) {
      return '<button type="button" data-c="' + i + '" aria-label="' + NAMES[i] + '"' + (i === E.ERASE ? ' class="dw-erase">擦' : ' style="background:' + c + '">') + '</button>'; }).join('');
    $('sk-widths').innerHTML = THICK.map(function (t, i) { return '<button type="button" data-w="' + i + '" aria-label="' + t + '"><i style="width:' + [6, 13, 24][i] + 'px;height:' + [6, 13, 24][i] + 'px"></i></button>'; }).join('');
  }

  /* ---------- 交出去 ---------- */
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
      var t = E.cleanText($('sk-input').value);
      if (!auto && !t) { BR.toast('先寫下你猜的'); $('sk-input').focus(); return; }
      $('sk-input').blur(); ok = NET.act('guess', { t: t });
    } else if (S.mode === 'judge') ok = NET.act('judge', { l: S.marks });
    if (ok) { keepDraft(); if (!auto) BR.sfx('b2-select'); update(); }
  }
  function sendOwn(auto) {
    var el = $('sk-own'), t = el ? E.cleanText(el.value) : '';
    if (!t) { if (!auto) { BR.toast('先寫下你的題目'); el.focus(); } return; }
    if (NET.act('pick', { t: t })) el.blur();
  }
  function tickClock() {
    var th = document.getElementById('sk-think'); if (th && BR.thinkSecs) th.textContent = '已等 ' + BR.thinkSecs(S.thinkKey || '') + ' 秒';
    if (!S.active || !S.net) return;
    var st = NET.state, left = st.deadline ? Math.max(0, Math.ceil((st.deadline - Date.now()) / 1000)) : -1, on = left >= 0 && !NET.rolling() && ['pick', 'draw', 'guess', 'judge', 'vote', 'vote2'].indexOf(st.phase) >= 0;
    if (on && (S.mode === 'draw' || S.mode === 'guess' || S.mode === 'judge') && Date.now() >= st.deadline && S.auto !== S.key && !S.wait) { S.auto = S.key; BR.toast(S.mode === 'judge' ? '時間到，照你勾的公布' : '時間到，幫你交出去了'); hidePanel(); submit(true); }
    if (on && S.mode === 'pick' && Date.now() >= st.deadline && S.auto !== S.key) { S.auto = S.key; sendOwn(true); } // 題目打到一半時間到：就用打好的
    if (on && (S.mode === 'vote' || S.mode === 'vote2') && Date.now() >= st.deadline && S.sel != null && S.myVote !== S.sel && S.auto !== S.key + '/' + S.sel) { S.auto = S.key + '/' + S.sel; BR.toast('時間到，照你選的投出去了'); confirmVote(); } // 選好還沒按確認，時間到照選的投
    var t = on ? String(left) : ''; if (S.sec === t) return; S.sec = t;
    var el = $('sk-time'); el.textContent = on ? '⏰ ' + t : ''; el.classList.toggle('hidden', !on); el.classList.toggle('hot', on && left <= 10);
    if (on && left <= 5 && left > 0 && (S.mode === 'draw' || S.mode === 'guess' || S.mode === 'judge')) BR.sfx('st-tick');
  }

  /* ---------- 畫面 ---------- */
  function setMode(m) {
    if (S.mode === 'draw' && m !== 'draw' && S.cur) { S.cur = null; S.pid = null; }
    S.mode = m; $('sketch').dataset.mode = m; show('sk-left', false);
    show('sk-stage', m === 'draw' || m === 'guess' || m === 'judge' || m === 'show'); show('sk-tools', m === 'draw'); show('sk-guess', m === 'guess');
    show('sk-body', m === 'pick' || m === 'wait' || m === 'vote' || m === 'vote2' || m === 'roll'); if (m !== 'guess') lenBadge(0); show('sk-show', m === 'show'); show('sk-judge', m === 'judge'); show('sk-list', m === 'judge' || m === 'show');
    if (m !== 'show') { stop($('sk-canvas')); show('sk-cap', false); show('sk-big', false); $('sk-canvas').style.visibility = ''; }
  }
  function task(big, small) { html($('sk-task'), (small ? '<small>' + small + '</small>' : '') + '<b>' + big + '</b>'); }
  function nth(i) { return '第 ' + (i + 1) + '／' + NET.state.v.n + ' 張'; }
  function update() {
    if (BR.seatWatch && NET.state.seats) BR.seatWatch(NET.state.seats);
    if (!S.active || !S.net) return;
    var st = NET.state, g = st.v; if (!g) return;
    var key = [st.token, st.round, NET.rolling() ? 'roll' : E.stage(g)].join('/'), fresh = key !== S.key;
    if (fresh) {
      var d = draft(); S.key = key; S.look = 0; S.sure = 0; S.marks = g.marks[g.at].slice(); S.sel = null; S.changing = false; S.myVote = null;
      S.cur = null; S.pid = null; S.ink = d.key === key && Array.isArray(d.ink) ? d.ink.filter(function (s) { return s[0] === -1 || E.goodInk([s]); }) : [];
      $('sk-input').value = d.key === key ? d.text || '' : ''; S.pic = null;
      if (st.phase !== 'over') { hidePanel(); if (st.phase === 'pick') window.SketchBoard.close(); }
    }
    lostNote();
    if (NET.rolling()) { rollView(); S.sec = -1; tickClock(); return; } S.rolled = -1;
    if (st.phase === 'reveal' || st.phase === 'over') { showPic(); return; }
    var voting = st.phase === 'vote' || st.phase === 'vote2';
    var mine = st.me >= 0 && !NET.pending() && (!g.done[st.me] || (voting && S.changing)), was = S.mode; S.wait = false;
    if (!mine) { setMode('wait'); waiting(); }
    else if (st.phase === 'pick') {
      setMode('pick'); task('選一個題目', '也可以自己出題，不要說出來');
      html($('sk-body'), '<div class="dw-pick"><div class="dw-words">' + g.choices[st.me].map(function (w, i) { return '<button type="button" class="btn btn-pink" data-pick="' + i + '">' + esc(w) + '</button>'; }).join('') + '</div><form class="dw-guess dw-own" autocomplete="off"><input id="sk-own" type="text" maxlength="' + E.TEXT + '" placeholder="自己出題…" aria-label="自己出題" autocomplete="off" enterkeyhint="send"><button type="submit">用這個</button></form></div>');
      if (fresh) $('sk-own').value = '';
    } else if (st.phase === 'vote' || st.phase === 'vote2') {
      var art = st.phase === 'vote2'; setMode(st.phase);
      task(art ? '誰畫得最好？' : '誰最好笑？', '點圖選好，再按「就投這張」・不能投自己，最高 +' + (art ? E.ART : E.FUNNY) + ' 分');
      var body = $('sk-body'), grid0 = body.querySelector('.sk-grid'), top = grid0 ? grid0.scrollTop : 0;
      html(body, '<div class="vote-wrap"><div class="sk-grid sk-vote">' + st.who.map(function (w, i) {
        var no = i === st.me ? '不能投自己' : g.ver[i][0] <= 0 ? '沒畫到，不能投' : '', sel = i === S.sel, cur = S.changing && i === S.myVote;
        return '<button type="button" class="sk-thumb' + (sel ? ' sel' : '') + '" data-vote="' + i + '" aria-pressed="' + sel + '"' + (no ? ' disabled' : '') + '><span class="sk-pic"><canvas width="240" height="240"></canvas></span><b>' + esc(E.word(g, i)) + '</b><small>' + esc(w.name) + ' 畫的</small>' + (no ? '<small class="no">' + no + '</small>' : cur ? '<small class="cur">你目前投這張</small>' : sel ? '<small class="sel">✓ 選這張</small>' : '') + '</button>';
      }).join('') + '</div><div class="vote-bar"><button type="button" data-dw="vote-confirm"' + (S.sel == null ? ' disabled' : '') + '>' + (S.sel == null ? '先選一張圖' : '就投這張') + '</button></div></div>');
      var grid1 = body.querySelector('.sk-grid'); if (grid1 && grid1.scrollTop !== top && !fresh) grid1.scrollTop = top; // 改選/別人投票更新不跳回最上面
      [].forEach.call(body.querySelectorAll('[data-vote]'), function (b) { var p = NET.page(Number(b.dataset.vote), 0); paintTo(b.querySelector('canvas'), p && p.d || []); });
    } else {
      var pg = st.phase === 'draw' ? null : NET.page(g.at, 0); setMode(st.phase);
      if (st.phase === 'draw') { task(esc(E.word(g, st.me)), '把它畫出來，不要寫字'); tools(); }
      else {
        S.wait = st.phase === 'guess' && !pg; S.pic = pg && pg.d || [];
        if (st.phase === 'guess') { task(S.wait ? '收圖中…' : esc(name(g.at)) + ' 畫的是什麼？', nth(g.at) + '・只能猜一次'); lenBadge(S.wait ? 0 : E.textLen(E.word(g, g.at))); }
        else { task('誰猜對了？', nth(g.at) + '・你的題目：' + esc(E.word(g, g.at))); answers(g, g.at, S.marks, true); }
      }
      $('sk-send').disabled = S.wait;
    }
    if (mine && st.phase !== 'judge') leftLine(); // 評分只有畫的人要做
    if (mine && (fresh || was !== S.mode) && !document.hidden) BR.sfx('turn-mine');
    layout(); paint(); S.sec = -1; tickClock();
  }
  /* ---------- 擲骰子抓位（畫面和傳情畫意共用） ---------- */
  function rollView() {
    var st = NET.state, step = ROLL.step(st.rollEnd - Date.now()), me = st.me, last = step === 2; setMode('roll');
    task(last ? '順序排好了！' : '擲骰子抓位', last && me >= 0 ? '你是第 ' + (me + 1) + ' 位' : '點數大的排前面');
    html($('sk-body'), ROLL.html(st, step, BR.avatarSVG, esc, '照這個順序，一張一張猜大家的圖', NET.isHost(), king));
    if (step === 0) ROLL.shake($('sk-body'));
    if (S.rolled !== step) { S.rolled = step; if (!document.hidden) BR.sfx(step === 0 ? 'b2-deal' : step === 1 ? 'b2-select' : 'turn-mine'); }
    clearTimeout(S.rollTimer); S.rollTimer = setTimeout(function () { if (S.active && S.net) update(); }, 110);
  }
  /* 還沒好的人：自己還在做也看得到，最後一個才知道大家在等他 */
  function leftLine() {
    var st = NET.state, g = st.v, l = []; if (!g) return;
    st.who.forEach(function (w, i) { if (g.done[i]) return; var a = Array.from(w.name), t = i === st.me ? '你' : esc(a.length > 5 ? a.slice(0, 4).join('') + '…' : w.name) + (NET.online(i) ? '' : '（斷線）'); if (i === st.me) l.unshift(t); else l.push(t); });
    var el = $('sk-left'), word = st.phase === 'pick' ? '選題目' : st.phase === 'draw' ? '畫好' : st.phase === 'vote' || st.phase === 'vote2' ? '投票' : '猜';
    html(el, '<b>' + (l.length === 1 && st.me >= 0 && !g.done[st.me] ? '只剩你還沒' + word + '，大家在等你' : '還沒' + word + ' ' + l.length + ' 人：' + l.join('、')) + '</b>'); el.classList.toggle('last', l.length === 1); show('sk-left', l.length > 0);
  }
  function confirmVote() { // 按「就投這張」才送出；改票也是覆寫自己那票
    if (S.sel == null) return false;
    if (NET.act('vote', { b: S.sel })) { S.myVote = S.sel; S.changing = false; update(); return true; }
    return false;
  }
  function waiting() {
    S.thinkKey = NET.state.round + '/' + NET.state.phase + '/' + (NET.state.v ? NET.state.v.at : ''); if (BR.thinkSecs) BR.thinkSecs(S.thinkKey);
    var st = NET.state, g = st.v, me = st.me, ph = st.phase, todo = st.who.filter(function (_, i) { return !g.done[i]; }), late = st.deadline && Date.now() >= st.deadline;
    var artist = me >= 0 && me === g.at && ph === 'guess', said = me >= 0 && (ph === 'guess' || ph === 'judge') && g.guesses[g.at][me];
    task(me < 0 ? '這一局先看' : NET.pending() ? '送出中…' : artist ? '大家在猜你的圖' : ph === 'judge' ? '等 ' + esc(name(g.at)) + ' 評分' : ph === 'pick' ? '選好了！' : ph === 'vote' || ph === 'vote2' ? '投好了！' : '交出去了！',
      ph === 'pick' ? '大家選題目' : ph === 'draw' ? '大家畫圖' : ph === 'vote' ? '大家選最好笑的' : ph === 'vote2' ? '大家選畫得最好的' : nth(g.at) + (artist ? '・題目：' + esc(E.word(g, g.at)) : ''));
    var myPic = (ph === 'vote' || ph === 'vote2') && me >= 0 && g.done[me] && S.myVote != null ? '你投了「' + esc(E.word(g, S.myVote)) + '」' + esc(name(S.myVote)) + ' 畫的<br>' : '';
    html($('sk-body'), '<div class="dw-wait"><p>' + (me < 0 ? '下一局就會跟大家一起玩。' : said ? '你猜：' + esc(said) + '<br>' : myPic) + (ph === 'judge' ? '看看 ' + esc(name(g.at)) + ' 覺得誰猜對' : todo.length ? '還在等 ' + todo.length + ' 個人（' + (BR.paceThink ? BR.paceThink() : '思考中') + '，<span id="sk-think"></span>）' : '馬上繼續…') + '</p><div class="dw-people">' + st.who.map(function (w, i) {
      var on = NET.online(i), at = i === g.at, ok = g.done[i];
      return '<div class="' + (ok ? 'ok' : on ? '' : 'off') + '">' + king(BR.avatarSVG(w.avatar, 44), w.id) + '<span>' + esc(w.name) + '</span><small>' + (ph === 'judge' ? (at ? (on ? '評分中' : '斷線') : g.guesses[g.at][i] ? '猜了' : '沒猜') : ph === 'guess' && at ? '畫的人' : ok ? '✓ 好了' : !on ? '斷線' : ph === 'pick' ? '選題目' : ph === 'draw' ? '畫圖中' : ph === 'vote' || ph === 'vote2' ? '投票中' : '思考中') + '</small></div>';
    }).join('') + '</div>' + (me >= 0 && ph === 'draw' && g.done[me] && todo.length && !late ? '<button type="button" class="dw-soft" data-dw="reopen">✏️ 我要再改一下</button>' : '') +
      (me >= 0 && (ph === 'vote' || ph === 'vote2') && g.done[me] && todo.length && !late ? '<button type="button" class="dw-soft" data-dw="vote-change">改投別張</button>' : '') +
      (NET.isHost() && todo.length ? '<button type="button" class="dw-soft" data-dw="hurry">' + (S.sure ? '再按一次：大家馬上交' : '不等了，繼續') + '</button>' : '') + '</div>');
  }

  /* ---------- 猜的答案：評分時可以按（edit），公布時只看 ---------- */
  function answers(g, at, marks, edit) {
    html($('sk-list'), NET.state.who.map(function (w, i) {
      if (i === at) return '';
      var t = g.guesses[at][i], ok = !!marks[i], h = '<small>' + esc(w.name) + '</small><b>' + (t ? esc(t) : '沒有猜') + '</b>';
      if (!t) return '<div class="none">' + h + '</div>';
      h = '<span>' + h + '</span><i>' + (ok ? '⭕' : '❌') + '<small>' + (edit ? (ok ? '對' : '不對') : ok ? '+1 分' : '沒中') + '</small></i>';
      return edit ? '<button type="button" class="' + (ok ? 'yes' : '') + '" data-m="' + i + '" aria-pressed="' + ok + '">' + h + '</button>' : '<div class="' + (ok ? 'yes' : '') + '">' + h + '</div>';
    }).join(''));
  }

  /* ---------- 公布 ---------- */
  function artistText(who, guesses, marks) { // 畫的人這張加減分
    var n = E.artist(guesses, marks); return n > 0 ? '全部猜對！' + esc(who) + ' +' + n + ' 分' : n < 0 ? '沒有人猜對，' + esc(who) + ' ' + n + ' 分' : '';
  }
  function medal(votes, i) { return E.best(votes).indexOf(i) >= 0 ? '🏅 最好笑獎 +' + E.FUNNY + ' 分' : ''; }
  function medals(g, i) { return [medal(g.fun, i), E.best(g.art || []).indexOf(i) >= 0 ? '🎨 畫得最好獎 +' + E.ART + ' 分' : ''].filter(Boolean).join('　'); }
  function showPic() {
    var st = NET.state, g = st.v, over = st.phase === 'over', at = over ? S.look : g.at, pg = NET.page(at, 0), wait = !pg, big = '', last = at + 1 >= g.n;
    setMode('show'); task(esc(name(at)) + ' 畫的', nth(at));
    if (wait) big = '<small>收圖中…</small>'; else if (pg.skip) big = '<b>' + esc(name(at)) + '</b><small>這張沒畫到 😅</small>';
    var pk = [st.token, st.round, at].join('/'), more = g.ver.filter(function (v) { return v[0] > 0; }).length > 1; if (S.pk !== pk) { S.pk = pk; stop($('sk-canvas')); }
    S.pic = pg && pg.d || null; html($('sk-cap'), '答案是「<b>' + esc(E.word(g, at)) + '</b>」<small>' + [artistText(name(at), g.guesses[at], g.marks[at]), over ? medals(g, at) : ''].filter(Boolean).join('　') + '</small>'); html($('sk-big'), big);
    answers(g, at, g.marks[at], false); show('sk-list', !(pg && pg.skip));
    show('sk-cap', true); show('sk-big', !!big); $('sk-canvas').style.visibility = big ? 'hidden' : '';
    var mine = over || NET.isHost(); show('sk-prev', over); show('sk-next', mine); show('sk-host', !mine); show('sk-replay', !!S.pic);
    $('sk-prev').disabled = !at; $('sk-next').textContent = last ? (over ? '回結果' : more ? '選最好笑的' : '看分數') : '下一張 ▶';
    var key = [at, st.phase, st.round].join(); if (key !== S.seen) { S.seen = key; BR.sfx(st.me >= 0 && g.marks[at][st.me] ? 'b2-win' : 'st-flip'); }
    layout(); paint(); S.sec = -1; tickClock();
    if (!over && S.pic && S.played !== pk) { S.played = pk; play($('sk-canvas'), S.pic); } // 公布時自己播一次
    if (over && ((!S.panel && !S.browse) || S.page === 'over')) showOver();
  }
  function flip(dir) {
    var st = NET.state;
    if (st.phase !== 'over') { NET.next(); return; }
    if (S.look + dir >= st.v.n) { S.browse = false; showOver(); } else { S.look = Math.max(0, S.look + dir); showPic(); }
  }
  function onEmo(list) {
    if (!S.active || S.mode !== 'show') return;
    list.forEach(function (e, i) {
      var el = document.createElement('i'); el.textContent = e; el.style.left = 8 + Math.random() * 76 + '%'; el.style.animationDelay = i * 0.12 + 's';
      $('sk-emos').appendChild(el); setTimeout(function () { el.remove(); }, 2600 + i * 120);
    });
  }

  /* ---------- 面板 ---------- */
  function showPanel(h) {
    var bar = $('voice-bar-sketch'), p = $('sk-panel'); $('sk-voice-home').appendChild(bar); // 語音列只有一份，先收好再換畫面
    p.innerHTML = '<div class="st-card">' + h + '</div>';
    var slot = p.querySelector('.st-voice'); if (slot) slot.appendChild(bar);
    p.classList.remove('hidden'); S.panel = true; BR.updateVoiceUI();
  }
  function hidePanel() { $('sk-voice-home').appendChild($('voice-bar-sketch')); $('sk-panel').classList.add('hidden'); S.panel = false; S.page = ''; }
  function showReady() { showRooms(); }
  function showRooms() {
    S.page = 'rooms'; S.net = false;
    var list = NET.rooms(), back = NET.saved() ? '<button class="btn btn-mint" data-dw="resume">▶ 回到剛剛的房間</button>' : NET.savedGuest() ? '<button class="btn btn-mint" data-dw="rejoin">▶ 回到剛剛的房間</button>' : '';
    showPanel('<h2>超級猜一猜</h2><p>自己畫、大家猜，畫的人決定誰猜對。<br>每個人用自己的手機，' + E.MIN + '～' + E.MAX + ' 人。</p>' + back + '<div class="st-rooms">' + (list.length ? list.map(function (r) {
      return '<div><span><b>' + esc(r.name) + '</b>' + r.humans + ' 人・' + (r.playing ? '玩到一半' : '等人加入') + '</span>' +
        '<button data-dw="join" data-room="' + esc(r.roomId) + '"' + (r.humans >= E.MAX ? ' disabled' : '') + '>' + (r.humans >= E.MAX ? '滿了' : r.playing ? '進去看' : '加入') + '</button></div>';
    }).join('') : '<p>現在沒有房間，開一間等家人進來吧。</p>') + '</div><button class="btn btn-mint" data-dw="create">開新房間</button>' +
      '<div class="st-sub"><button data-dw="help">玩法說明</button><button data-dw="avatar">換人物</button></div><div class="st-sub"><button data-dw="words">✏️ 我們家的題目</button></div><div class="st-sub"><button data-dw="gallery">🎨 畫廊</button><button data-dw="hall">回大廳</button></div>');
  }
  function onRooms() {
    var list = NET.rooms(), el = $('hall-sketch-meta');
    if (el) el.textContent = list.length ? list.length + ' 間房間・可以加入' : '';
    if (!S.active || S.page !== 'rooms' || S.net) return;
    var sig = JSON.stringify(list.map(function (r) { return [r.roomId, r.name, r.humans, r.playing]; }));
    if (sig !== S.roomSig) { S.roomSig = sig; showRooms(); }
  }
  function help() {
    S.page = 'help';
    showPanel('<h2>玩法說明</h2><div class="st-help dw-help"><p><b>抓位：</b>每一局先擲骰子，點數大的排前面，照順序猜大家的圖。</p><p><b>1.</b> 每個人先選一個題目，或<b>自己出題</b>，不要說出來。</p><p><b>2.</b> 大家同時畫自己的題目。</p><p><b>3.</b> 一張一張看圖，其他人同時猜，每張<b>只能猜一次</b>。</p>' +
      '<p><b>4.</b> 畫的人看大家的答案，<b>決定誰猜對</b>，按「公布」。</p><p><b>計分：</b>猜對的人 +1 分。<b>全部猜對，畫的人 +' + E.ALL_HIT + ' 分；全部猜錯，畫的人 ' + E.ALL_MISS + ' 分</b>；有對有錯，畫的人不加不扣。</p><p><b>5.</b> 全部看完，先投<b>最好笑</b>、再投<b>畫得最好</b>，每獎一人一票、不能投自己，點圖選好再按「就投這張」，投完大家還沒投完前可以改投別張，最高票各 +' + E.FUNNY + ' 分。猜圖時左上角會告訴你題目有幾個字。</p>' +
      '<p>圖裡<b>不要寫字</b>。答案跟題目一樣的會先幫你選「對」，按一下可以改。</p></div><button class="btn btn-pink" data-dw="' + (S.net ? 'menu' : 'rooms') + '">知道了</button>');
  }
  function menu() {
    var st = NET.state, busy = NET.isHost() && ['pick', 'draw', 'guess', 'judge', 'vote', 'vote2'].indexOf(st.phase) >= 0; S.page = 'menu'; S.boss = st.hostId;
    showPanel('<h2>選單</h2>' + BR.hostLine(st) + '<button class="btn btn-pink" data-dw="close">繼續玩</button><div class="st-voice"></div>' +
      '<div class="st-sub"><button data-dw="music">音樂：' + (BR.state.musicOn ? '開' : '關') + '</button><button data-dw="sfx">音效：' + (BR.state.sfxOn ? '開' : '關') + '</button></div>' +
      (busy ? '<div class="st-sub"><button data-dw="hurry-menu">不等了，大家馬上交</button></div>' : '') +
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
    return '<p class="dw-win">' + (top > 0 ? '🏆 ' + win.join('、') + '　' + top + ' 分' : '這局太難了，沒有贏家') + '</p>' + funnyHTML() + '<div class="st-seats dw-seats">' + list.map(function (x) {
      return '<div class="' + (top > 0 && x.n === top ? 'win' : '') + (x.on ? '' : ' off') + '">' + king(BR.avatarSVG(x.w.avatar, 40), x.w.id) + '<span>' + esc(x.w.name) + '</span><b>' + x.n + ' 分</b><small>第 ' + (1 + list.filter(function (y) { return y.n > x.n; }).length) + ' 名</small><small>' + (x.on ? '累計 ' + (st.total[x.w.id] | 0) : '離開了') + '</small></div>';
    }).join('') + late.map(function (s) { return '<div>' + king(BR.avatarSVG(s.avatar, 40), s.id) + '<span>' + esc(s.name) + '</span><small>下一局加入</small></div>'; }).join('') + '</div>';
  }
  function funnyHTML() {
    var st = NET.state, one = function (icon, label, votes, pts) { var l = E.best(votes || []); return l.length ? '<p class="sk-fun">' + icon + ' ' + label + '：<b>' + l.map(function (i) { return esc(name(i)); }).join('、') + '</b>（' + votes[l[0]] + ' 票）+' + pts + ' 分</p>' : ''; };
    return one('🏅', '最好笑', st.v.fun, E.FUNNY) + one('🎨', '畫得最好', st.v.art, E.ART);
  }
  function themeHTML() {
    var home = NET.state.theme === 'home', b = '<button data-dw="words">✏️ 寫題目</button>';
    return NET.isHost() ? '<div class="st-sub"><button data-dw="theme">題目：' + THEMES[NET.state.theme].name + '</button>' + (home ? b : '') + '</div>' : home ? '<div class="st-sub">' + b + '</div>' : '';
  }
  function showThemes() {
    S.page = 'theme'; showPanel('<h2>這局畫什麼？</h2><div class="st-choices sk-themes">' + Object.keys(THEMES).map(function (k) { return '<button data-dw="set-theme" data-v="' + k + '" aria-pressed="' + (NET.state.theme === k) + '">' + THEMES[k].name + '<small>' + THEMES[k].hint + '</small></button>'; }).join('') + '</div><button class="btn btn-pink" data-dw="back">好了</button>');
  }
  /* 我們家的題目：全家共用一份，存在雲端 */
  function showWords(text) {
    var B = window.SketchBoard, l = B.words(); S.words = JSON.stringify(l); var el = $('sk-word'), keep = text != null ? text : el && S.page === 'words' ? el.value : ''; S.page = 'words';
    showPanel('<h2>我們家的題目</h2><p>主題選「我們家」就會抽到，全家共用。<br>網路上沒有密碼，不要寫電話、地址。</p><form class="dw-guess" autocomplete="off"><input id="sk-word" type="text" maxlength="' + E.TEXT + '" placeholder="例如：阿公釣到鞋子" aria-label="新的題目" autocomplete="off" enterkeyhint="send"><button type="submit">加入</button></form><div class="sk-words">' +
      (l.length ? l.slice().reverse().map(function (x) { return '<div><span>' + esc(x.t) + '</span><button data-dw="del-word" data-v="' + esc(x.id) + '" aria-label="刪掉 ' + esc(x.t) + '">刪</button></div>'; }).join('') : '<p>還沒有人寫，先用內建的家裡題目。</p>') + '</div><button class="btn btn-pink" data-dw="back">好了</button>');
    $('sk-word').value = keep;
  }
  function wordsChanged() { if (S.page === 'words' && S.panel && S.words !== JSON.stringify(window.SketchBoard.words())) showWords(); } // 沒變就不重畫，免得按到一半的「刪掉？」跳掉
  function addWord() {
    var B = window.SketchBoard, t = E.cleanText($('sk-word').value); if (!t) { BR.toast('先寫下題目'); $('sk-word').focus(); return; }
    if (B.words().some(function (x) { return x.t === t; })) { BR.toast('這題已經有了'); return; }
    if (B.words().length >= E.WORDS) { BR.toast('最多 ' + E.WORDS + ' 題，先刪掉幾題'); return; }
    B.addWord(t, function (ok) { if (!ok) { BR.toast('連不上，沒有加成功'); return; } BR.toast('加好了'); if (S.page === 'words' && S.panel) { showWords(''); $('sk-word').focus(); } });
  }
  function startGame() { // 「我們家」先拿最新的題目，最多等 2 秒
    if (NET.state.theme !== 'home') { NET.start(); return; }
    var token = NET.state.token, gone = 0, run = function () { if (gone++ || NET.state.token !== token) return; NET.start(); };
    window.SketchBoard.loadWords(run); setTimeout(run, 2000);
  }
  function startHTML(text) {
    var st = NET.state, n = st.seats.filter(function (s) { return s.on; }).length;
    if (!NET.isHost()) return '<p>題目：<b>' + THEMES[st.theme].name + '</b>　時間：<b>' + E.TIMES[st.time].name + '</b></p>' + themeHTML() + '<p class="st-wait">' + (!st.joined ? '正在進房間…' : st.lost ? BR.lostText(st.lost) : '等房主按開始') + '</p>';
    return themeHTML() + '<div class="st-choices dw-time">' + Object.keys(E.TIMES).map(function (k) {
      var t = E.TIMES[k]; return '<button data-dw="time" data-v="' + k + '" aria-pressed="' + (st.time === k) + '">' + t.name + '<small>' + (t.draw ? '畫 ' + t.draw + ' 秒' : '慢慢畫') + '</small></button>'; }).join('') + '</div>' +
      '<button class="btn btn-pink" data-dw="start"' + (n < E.MIN ? ' disabled' : '') + '>' + (n < E.MIN ? '還差 ' + (E.MIN - n) + ' 個人' : text) + '</button>' + BR.awakeHint();
  }
  /* 邀請 Muse：產生一段提示詞，家人複製貼到自己的 Muse 對話框，Muse 自己進房當玩家。
     不是每個房間都有代號，所以提示詞講清楚遊戲、房主、房間名稱，Muse 靠房名從大廳加入。 */
  function inviteText() {
    var st = NET.state, host = st.seats.filter(function (s) { return s.id === st.hostId; })[0];
    var hostName = host ? host.name : String(st.roomName || '').replace(/的房間$/, '');
    return '請你進歡樂遊戲館陪玩，當一個玩家。\n' +
      '遊戲：超級猜一猜\n' +
      '房主：' + hostName + '\n' +
      '房間名稱：' + st.roomName + '\n陪玩速度：' + (BR.invitePace && BR.invitePace() === 'serious' ? '🧠 認真' : '⚡ 快速') + '\n\n' +
      '做法：\n' +
      '1. 第一次先把遊戲專案 clone 到你的 workspace：git clone https://github.com/blueair0825-dev/taiwan-mahjong-game（已經有了就 git pull 更新）。\n' +
      '2. 進 taiwan-mahjong-game/tools/muse-player，先 npm install（裝過可跳過），再背景啟動：node bot.js --game sketch --room-name "' + st.roomName + '" --host-name "' + hostName + '" --pace ' + (BR.invitePace ? BR.invitePace() : 'fast') + ' --name "你自己的名字"。\n' +
      '3. 用同資料夾的 cmd.js 操作：node cmd.js wait 等需要你動作，再照提示選題（pick）、畫圖（preview 先看預覽再 draw）、猜圖（看 state 的 imagePng 再 guess）、評分（judge）、最後兩獎投票（vote 投兩次：先最好笑、再畫得最好，不能投自己）。細節看 tools/muse-player/README.md。\n' +
      '4. 選題、畫圖、猜圖、評分都自己決定，不要把你的題目告訴任何人。\n' +
      '5. 這次邀請只玩這一間房：房主離開、房間關閉，或這局結束房主不再開下一局，你就離開房間回大廳、結束小程式（node cmd.js leave，然後 quit），不要跟去其他房間，等下一次邀請再進來。房主關房或房間結束時小程式會自己退出，你把 state 裡的原因告訴我即可。\n' +
      '6. 同名房間有兩間時，小程式會驗房主、進最新開的那間；找不到房間它找滿 90 秒會停下來，你把原因告訴我，不要亂進別人的房。這段提示詞如果缺遊戲、房主或房間名稱，先問我重新複製，不要自己猜。';
  }
  function showInvite() {
    S.page = 'invite';
    showPanel('<h2>邀請 Muse</h2><p>複製下面這段，貼到你自己的 Muse 對話框，<br>它就會自己進來這間房陪玩。</p>' +
      (BR.paceHTML ? BR.paceHTML() : '') + '<textarea id="sk-invite-text" class="sk-invite-text" readonly aria-label="邀請 Muse 的提示詞"></textarea>' +
      '<p id="sk-invite-note" class="sk-invite-note"></p>' +
      '<button class="btn btn-pink" data-dw="copy-invite">複製提示詞</button>' +
      '<div class="st-sub"><button data-dw="back">回到房間</button></div>');
    $('sk-invite-text').value = inviteText(); if (BR.bindPace) BR.bindPace(function () { $('sk-invite-text').value = inviteText(); });
  }
  function copyInvite(b) {
    var ta = $('sk-invite-text'), note = $('sk-invite-note'), text = ta.value;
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
    S.page = 'over'; showPanel('<h2>🎨 全部看完了！</h2>' + scoreHTML() + startHTML('再玩一局') + '<button class="btn btn-blue" data-dw="look">再看一次大家的圖</button><div class="st-voice"></div><div class="st-sub">' + inviteBtn() + '<button data-dw="gallery">🎨 畫廊</button><button data-dw="hall">離開房間</button></div>');
  }
  function onNet(why) {
    if (!S.active || !S.net) return;
    if (why === 'closed') { S.net = false; NET.leave(); idle(); showRooms(); return; }
    if (why === 'leave') { leave(); return; } // 等房主時，在框裡按了離開
    var st = NET.state;
    if (st.phase === 'room') { if (!S.panel || (S.page !== 'theme' && S.page !== 'words' && S.page !== 'invite')) showRoom(); return; } // 正在挑主題、寫題目、複製邀請：不要打斷
    if (S.page === 'invite' && st.phase === 'over') return; // 結算畫面複製邀請中，不要打斷
    if (why === 'page' && (S.mode === 'draw' || S.mode === 'pick')) return; // 別人的圖到了，不要打擾正在畫的人
    if (st.phase !== 'over') S.browse = false;
    update();
    if (S.panel && S.page === 'menu' && S.boss !== st.hostId) menu(); // 換房主了，選單的字跟著換
  }

  /* ---------- 進出與按鈕 ---------- */
  function idle() { S.key = S.seen = ''; S.ink = []; S.pic = null; S.look = 0; S.browse = false; S.pk = S.played = ''; setMode('wait'); html($('sk-task'), '<b>超級猜一猜</b>'); html($('sk-body'), ''); show('sk-time', false); lostNote(); }
  function lostNote() { var l = NET.state.mode && NET.state.lost, t = $('sk-task'); if (l) t.dataset.lost = BR.lostText(l); else delete t.dataset.lost; } // 斷線提示換掉最上面那行小字，不多佔位置
  function open() { S.active = true; BR.showScreen('sketch'); idle(); S.roomSig = ''; showRooms(); layout(); }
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
    else if (act === 'start') startGame();
    else if (act === 'theme') showThemes();
    else if (act === 'set-theme') { NET.setTheme(b.dataset.v); if (b.dataset.v === 'home') window.SketchBoard.loadWords(); goBack(); }
    else if (act === 'words') { showWords(''); window.SketchBoard.loadWords(wordsChanged); }
    else if (act === 'del-word') { if (sure(b, '刪掉？')) window.SketchBoard.delWord(b.dataset.v, function (ok) { if (!ok) { BR.toast('連不上，沒有刪成功'); S.words = ''; } wordsChanged(); }); }
    else if (act === 'invite') showInvite();
    else if (act === 'copy-invite') copyInvite(b);
    else if (act === 'back') goBack();
    else if (act === 'gallery') window.SketchBoard.open();
    else if (act === 'look') { S.browse = true; S.look = 0; hidePanel(); showPic(); }
    else if (act === 'close') { hidePanel(); if (NET.state.phase === 'over') showOver(); }
    else if (act === 'menu') menu();
    else if (act === 'rooms') showRooms();
    else if (act === 'help') help();
    else if (act === 'hurry-menu') { if (sure(b, '確定？再按一次')) { hidePanel(); NET.hurry(); } }
    else if (act === 'leave') { if (sure(b, NET.isHost() ? (BR.hasOthers(NET.state) ? '會換別人當房主，再按一次' : '房間會關掉，再按一次') : '確定離開？再按一次')) leave(); }
    else if (act === 'hall') leave();
  }
  function onBody(e) {
    var b = e.target.closest('[data-pick],[data-vote],[data-dw]'); if (!b) return;
    BR.ensureAudio(); BR.sfx('click');
    if (b.dataset.dw === 'skip-roll') NET.skipRoll();
    else if (b.dataset.pick) NET.act('pick', { c: Number(b.dataset.pick) });
    else if (b.dataset.dw === 'vote-confirm') confirmVote();
    else if (b.dataset.dw === 'vote-change') { S.changing = true; S.sel = S.myVote; update(); }
    else if (b.dataset.vote) { S.sel = Number(b.dataset.vote); update(); } // 先選中，按「就投這張」才送出
    else if (b.dataset.dw === 'reopen') NET.act('reopen');
    else if (b.dataset.dw === 'hurry') {
      if (S.sure) { S.sure = 0; NET.hurry(); return; }
      S.sure = 1; update(); clearTimeout(S.sureTimer); S.sureTimer = setTimeout(function () { S.sure = 0; if (S.mode === 'wait') update(); }, 4000);
    }
  }
  function bind() {
    buildTools();
    var len = document.createElement('div'); len.id = 'sk-len'; len.className = 'dw-len hidden'; $('sk-stage').appendChild(len);
    $('btn-enter-sketch').addEventListener('click', function () { BR.ensureAudio(); BR.sfx('click'); open(); });
    var cv = $('sk-canvas');
    cv.addEventListener('pointerdown', down); cv.addEventListener('pointermove', move); cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    ['touchstart', 'touchmove'].forEach(function (t) { $('sk-stage').addEventListener(t, function (e) { if (S.mode === 'draw' && e.cancelable) e.preventDefault(); }, { passive: false }); }); // 畫的時候整頁不要跟著滑
    $('sk-tools').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b || S.mode !== 'draw') return;
      if (b.dataset.c) S.color = Number(b.dataset.c);
      else if (b.dataset.w) S.width = Number(b.dataset.w);
      else if (b.id === 'sk-undo') { S.ink.pop(); paint(); keepDraft(); }
      else if (b.id === 'sk-clear') { S.ink.push([-1, 0, '']); paint(); keepDraft(); BR.toast('清掉了，按「復原」可以救回來'); }
      else if (b.id === 'sk-done') { submit(); return; }
      BR.sfx('b2-deselect'); tools();
    });
    $('sk-guess').addEventListener('submit', function (e) { e.preventDefault(); BR.ensureAudio(); if (!S.wait) submit(); });
    $('sk-input').addEventListener('input', keepDraft);
    $('sketch').addEventListener('focusout', function () { setTimeout(function () { window.scrollTo(0, 0); }, 60); }); // iPhone 收起鍵盤後畫面會停在被推上去的位置
    $('sk-body').addEventListener('click', onBody);
    $('sk-body').addEventListener('submit', function (e) { e.preventDefault(); BR.ensureAudio(); BR.sfx('click'); sendOwn(); });
    $('sk-prev').addEventListener('click', function () { flip(-1); }); $('sk-next').addEventListener('click', function () { flip(1); });
    $('sk-panel').addEventListener('submit', function (e) { e.preventDefault(); BR.ensureAudio(); BR.sfx('click'); addWord(); });
    $('sk-react').innerHTML = NET.EMOS.map(function (e, i) { return '<button type="button" data-e="' + i + '" aria-label="表情">' + e + '</button>'; }).join('') + '<button type="button" id="sk-replay">重播</button>';
    $('sk-react').addEventListener('click', function (e) {
      if (e.target.closest('#sk-replay')) { BR.ensureAudio(); BR.sfx('click'); if (S.pic) play($('sk-canvas'), S.pic); return; }
      var b = e.target.closest('[data-e]'), now = Date.now(); if (!b || now - (S.emoAt || 0) < 600) return;
      S.emoAt = now; onEmo([NET.EMOS[b.dataset.e]]); NET.act('emo', { e: Number(b.dataset.e) });
    });
    $('sk-list').addEventListener('click', function (e) {
      var b = e.target.closest('[data-m]'), g = NET.state.v; if (!b || S.mode !== 'judge') return;
      BR.ensureAudio(); BR.sfx('b2-select'); S.marks[b.dataset.m] = S.marks[b.dataset.m] ? 0 : 1; answers(g, g.at, S.marks, true);
    });
    $('sk-publish').addEventListener('click', function () { BR.ensureAudio(); if (S.mode === 'judge') submit(); });
    $('sk-menu').addEventListener('click', function () { BR.sfx('click'); if (S.cur) finish(); if (NET.state.phase === 'over') { S.browse = false; showOver(); } else menu(); });
    $('sk-panel').addEventListener('click', function (e) { var b = e.target.closest('[data-dw]'); if (b) onPanel(b); });
    window.addEventListener('resize', function () { requestAnimationFrame(layout); });
    if (window.ResizeObserver) { var ro = new ResizeObserver(function () { layout(); }); ro.observe($('sketch')); ro.observe($('sk-stage')); }
    setInterval(function () { if (!S.net) onRooms(); }, 5000); // 房間關掉很久的要從清單拿掉
    setInterval(tickClock, 250);
    NET.state.onChange = onNet; NET.state.onRooms = onRooms; NET.state.onEmo = onEmo;
  }
  bind();
  window.SketchGame = { open: open, joinRoom: function (id) { open(); onPanel({ dataset: { dw: 'join', room: id } }); }, back: function (same) { open(); onPanel({ dataset: { dw: same ? 'resume' : 'create' } }); }, paint: paintTo, play: play, medal: medal, artistText: artistText, onAvatarChange: onAvatarChange, debug: function () { return S; } };
})();
