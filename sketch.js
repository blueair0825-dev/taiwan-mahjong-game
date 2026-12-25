/* 超級猜一猜 sketch.js — 畫面：選題目、畫圖、大家猜、畫的人評分、公布。規則在 sketch-engine.js，房間在 sketch-net.js。
   畫布和工具跟 draw.js 一樣，class 共用 draw.css，id 用 sk- 開頭 */
(function () {
  'use strict';
  var E = window.SketchEngine, NET = window.SketchNet, BR = window.__sketchBridge;
  if (!E || !NET || !BR) return;
  var DRAFT = 'catmj-sketch-draft', PAPER = '#ffffff', NAMES = ['黑色', '紅色', '橘色', '黃色', '綠色', '藍色', '紫色', '咖啡色', '橡皮擦'], THICK = ['細', '中', '粗'];
  var S = { active: false, net: false, page: '', mode: '', key: '', ink: [], cur: null, pid: null, color: 0, last: 0, width: 1, auto: '', look: 0, marks: [], seen: '', sec: -1 };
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
    var cv = $('sk-canvas'), c = cv.getContext('2d'), k = cv.width / E.SIZE, ink = S.mode === 'draw' ? S.ink : S.pic || [];
    c.fillStyle = PAPER; c.fillRect(0, 0, cv.width, cv.height);
    ink.forEach(function (s) { if (s[0] === -1) { c.fillStyle = PAPER; c.fillRect(0, 0, cv.width, cv.height); } else line(c, k, s, E.dec(s[2])); });
    if (S.cur) line(c, k, S.cur, S.cur[2]);
  }
  function layout() {
    var box = $('sketch'); if (!S.active || !box.clientWidth) return;
    box.classList.toggle('dw-land', box.clientWidth > box.clientHeight * 1.05);
    var st = $('sk-stage'), cv = $('sk-canvas'), side = Math.floor(Math.min(st.clientWidth, st.clientHeight)); if (side < 20) return;
    var px = Math.round(side * Math.min(2, window.devicePixelRatio || 1));
    cv.style.width = cv.style.height = side + 'px';
    if (cv.width !== px) { cv.width = cv.height = px; paint(); }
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
    if (!S.active || !S.net) return;
    var st = NET.state, left = st.deadline ? Math.max(0, Math.ceil((st.deadline - Date.now()) / 1000)) : -1, on = left >= 0 && ['pick', 'draw', 'guess', 'judge'].indexOf(st.phase) >= 0;
    if (on && (S.mode === 'draw' || S.mode === 'guess' || S.mode === 'judge') && Date.now() >= st.deadline && S.auto !== S.key && !S.wait) { S.auto = S.key; BR.toast(S.mode === 'judge' ? '時間到，照你勾的公布' : '時間到，幫你交出去了'); hidePanel(); submit(true); }
    if (on && S.mode === 'pick' && Date.now() >= st.deadline && S.auto !== S.key) { S.auto = S.key; sendOwn(true); } // 題目打到一半時間到：就用打好的
    var t = on ? String(left) : ''; if (S.sec === t) return; S.sec = t;
    var el = $('sk-time'); el.textContent = on ? '⏰ ' + t : ''; el.classList.toggle('hidden', !on); el.classList.toggle('hot', on && left <= 10);
    if (on && left <= 5 && left > 0 && (S.mode === 'draw' || S.mode === 'guess' || S.mode === 'judge')) BR.sfx('st-tick');
  }

  /* ---------- 畫面 ---------- */
  function setMode(m) {
    if (S.mode === 'draw' && m !== 'draw' && S.cur) { S.cur = null; S.pid = null; }
    S.mode = m; $('sketch').dataset.mode = m;
    show('sk-stage', m === 'draw' || m === 'guess' || m === 'judge' || m === 'show'); show('sk-tools', m === 'draw'); show('sk-guess', m === 'guess');
    show('sk-body', m === 'pick' || m === 'wait'); show('sk-show', m === 'show'); show('sk-judge', m === 'judge'); show('sk-list', m === 'judge' || m === 'show');
    if (m !== 'show') { show('sk-cap', false); show('sk-big', false); $('sk-canvas').style.visibility = ''; }
  }
  function task(big, small) { html($('sk-task'), (small ? '<small>' + small + '</small>' : '') + '<b>' + big + '</b>'); }
  function nth(i) { return '第 ' + (i + 1) + '／' + NET.state.v.n + ' 張'; }
  function update() {
    if (!S.active || !S.net) return;
    var st = NET.state, g = st.v; if (!g) return;
    var key = [st.token, st.round, E.stage(g)].join('/'), fresh = key !== S.key;
    if (fresh) {
      var d = draft(); S.key = key; S.look = 0; S.sure = 0; S.marks = g.marks[g.at].slice();
      S.cur = null; S.pid = null; S.ink = d.key === key && Array.isArray(d.ink) ? d.ink.filter(function (s) { return s[0] === -1 || E.goodInk([s]); }) : [];
      $('sk-input').value = d.key === key ? d.text || '' : ''; S.pic = null;
      if (st.phase !== 'over') hidePanel();
    }
    show('sk-note', st.hostOff);
    if (st.phase === 'reveal' || st.phase === 'over') { showPic(); return; }
    var mine = st.me >= 0 && !g.done[st.me] && !NET.pending(), was = S.mode; S.wait = false;
    if (!mine) { setMode('wait'); waiting(); }
    else if (st.phase === 'pick') {
      setMode('pick'); task('選一個題目', '也可以自己出題，不要說出來');
      html($('sk-body'), '<div class="dw-pick"><div class="dw-words">' + g.choices[st.me].map(function (w, i) { return '<button type="button" class="btn btn-pink" data-pick="' + i + '">' + esc(w) + '</button>'; }).join('') + '</div><form class="dw-guess dw-own" autocomplete="off"><input id="sk-own" type="text" maxlength="' + E.TEXT + '" placeholder="自己出題…" aria-label="自己出題" autocomplete="off" enterkeyhint="send"><button type="submit">用這個</button></form></div>');
      if (fresh) $('sk-own').value = '';
    } else {
      var pg = st.phase === 'draw' ? null : NET.page(g.at, 0); setMode(st.phase);
      if (st.phase === 'draw') { task(esc(E.word(g, st.me)), '把它畫出來，不要寫字'); tools(); }
      else {
        S.wait = st.phase === 'guess' && !pg; S.pic = pg && pg.d || [];
        if (st.phase === 'guess') task(S.wait ? '收圖中…' : esc(name(g.at)) + ' 畫的是什麼？', nth(g.at) + '・只能猜一次');
        else { task('誰猜對了？', nth(g.at) + '・你的題目：' + esc(E.word(g, g.at))); answers(g, g.at, S.marks, true); }
      }
      $('sk-send').disabled = S.wait;
    }
    if (mine && (fresh || was !== S.mode) && !document.hidden) BR.sfx('turn-mine');
    layout(); paint(); S.sec = -1; tickClock();
  }
  function waiting() {
    var st = NET.state, g = st.v, me = st.me, ph = st.phase, todo = st.who.filter(function (_, i) { return !g.done[i]; }), late = st.deadline && Date.now() >= st.deadline;
    var artist = me >= 0 && me === g.at && ph === 'guess', said = me >= 0 && (ph === 'guess' || ph === 'judge') && g.guesses[g.at][me];
    task(me < 0 ? '這一局先看' : NET.pending() ? '送出中…' : artist ? '大家在猜你的圖' : ph === 'judge' ? '等 ' + esc(name(g.at)) + ' 評分' : ph === 'pick' ? '選好了！' : '交出去了！',
      ph === 'pick' ? '大家選題目' : ph === 'draw' ? '大家畫圖' : nth(g.at) + (artist ? '・題目：' + esc(E.word(g, g.at)) : ''));
    html($('sk-body'), '<div class="dw-wait"><p>' + (me < 0 ? '下一局就會跟大家一起玩。' : said ? '你猜：' + esc(said) + '<br>' : '') + (ph === 'judge' ? '看看 ' + esc(name(g.at)) + ' 覺得誰猜對' : todo.length ? '還在等 ' + todo.length + ' 個人' : '馬上繼續…') + '</p><div class="dw-people">' + st.who.map(function (w, i) {
      var on = NET.online(i), at = i === g.at, ok = g.done[i];
      return '<div class="' + (ok ? 'ok' : on ? '' : 'off') + '">' + BR.avatarSVG(w.avatar, 44) + '<span>' + esc(w.name) + '</span><small>' + (ph === 'judge' ? (at ? (on ? '評分中' : '斷線') : g.guesses[g.at][i] ? '猜了' : '沒猜') : ph === 'guess' && at ? '畫的人' : ok ? '✓ 好了' : !on ? '斷線' : ph === 'pick' ? '選題目' : ph === 'draw' ? '畫圖中' : '想答案') + '</small></div>';
    }).join('') + '</div>' + (me >= 0 && ph === 'draw' && g.done[me] && todo.length && !late ? '<button type="button" class="dw-soft" data-dw="reopen">✏️ 我要再改一下</button>' : '') +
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
  function showPic() {
    var st = NET.state, g = st.v, over = st.phase === 'over', at = over ? S.look : g.at, pg = NET.page(at, 0), wait = !pg, big = '', last = at + 1 >= g.n;
    setMode('show'); task(esc(name(at)) + ' 畫的', nth(at));
    if (wait) big = '<small>收圖中…</small>'; else if (pg.skip) big = '<b>' + esc(name(at)) + '</b><small>這張沒畫到 😅</small>';
    S.pic = pg && pg.d || null; html($('sk-cap'), '答案是「<b>' + esc(E.word(g, at)) + '</b>」'); html($('sk-big'), big);
    answers(g, at, g.marks[at], false); show('sk-list', !(pg && pg.skip));
    show('sk-cap', true); show('sk-big', !!big); $('sk-canvas').style.visibility = big ? 'hidden' : '';
    var mine = over || NET.isHost(); show('sk-prev', over); show('sk-next', mine); show('sk-host', !mine);
    $('sk-prev').disabled = !at; $('sk-next').textContent = last ? (over ? '回結果' : '看分數') : '下一張 ▶';
    var key = [at, st.phase, st.round].join(); if (key !== S.seen) { S.seen = key; BR.sfx(st.me >= 0 && g.marks[at][st.me] ? 'b2-win' : 'st-flip'); }
    layout(); paint(); S.sec = -1; tickClock();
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
    }).join('') : '<p>現在沒有房間，開一間等家人進來吧。</p>') + '</div><button class="btn btn-pink" data-dw="create">開新房間</button>' +
      '<div class="st-sub"><button data-dw="help">玩法說明</button><button data-dw="avatar">換人物</button></div><div class="st-sub"><button data-dw="hall">回大廳</button></div>');
  }
  function onRooms() {
    var list = NET.rooms(), el = $('hall-sketch-meta');
    if (el) el.textContent = list.length ? list.length + ' 間房間・可以加入' : '自己畫、大家猜，3～8 人連線';
    if (!S.active || S.page !== 'rooms' || S.net) return;
    var sig = JSON.stringify(list.map(function (r) { return [r.roomId, r.name, r.humans, r.playing]; }));
    if (sig !== S.roomSig) { S.roomSig = sig; showRooms(); }
  }
  function help() {
    S.page = 'help';
    showPanel('<h2>玩法說明</h2><div class="st-help dw-help"><p><b>1.</b> 每個人先選一個題目，或<b>自己出題</b>，不要說出來。</p><p><b>2.</b> 大家同時畫自己的題目。</p><p><b>3.</b> 一張一張看圖，其他人同時猜，每張<b>只能猜一次</b>。</p>' +
      '<p><b>4.</b> 畫的人看大家的答案，<b>決定誰猜對</b>，按「公布」。</p><p><b>計分：</b>猜對的人得 1 分，畫的人不得分。全部看完，分數最高的贏。</p>' +
      '<p>圖裡<b>不要寫字</b>。答案跟題目一樣的會先幫你選「對」，按一下可以改。</p></div><button class="btn btn-pink" data-dw="' + (S.net ? 'menu' : 'rooms') + '">知道了</button>');
  }
  function menu() {
    var st = NET.state, busy = NET.isHost() && ['pick', 'draw', 'guess', 'judge'].indexOf(st.phase) >= 0; S.page = 'menu';
    showPanel('<h2>選單</h2><button class="btn btn-pink" data-dw="close">繼續玩</button><div class="st-voice"></div>' +
      '<div class="st-sub"><button data-dw="music">音樂：' + (BR.state.musicOn ? '開' : '關') + '</button><button data-dw="sfx">音效：' + (BR.state.sfxOn ? '開' : '關') + '</button></div>' +
      (busy ? '<div class="st-sub"><button data-dw="hurry-menu">不等了，大家馬上交</button></div>' : '') +
      '<div class="st-sub"><button data-dw="help">玩法說明</button><button data-dw="leave">離開房間</button></div>');
  }
  function seatsHTML() {
    var st = NET.state, h = '';
    for (var i = 0; i < Math.max(E.MIN, st.seats.length); i++) {
      var s = st.seats[i];
      h += s ? '<div class="' + (s.on ? '' : 'off') + '">' + BR.avatarSVG(s.avatar, 40) + '<span>' + esc(s.name) + '</span><small>' + (!s.on ? '斷線' : s.id === st.hostId ? '房主' : '準備好了') + '</small></div>' : '<div class="empty"><span>空位</span></div>';
    }
    return '<div class="st-seats dw-seats">' + h + '</div>';
  }
  function scoreHTML() { // 結算：這局分數由高到低，下面是這個房間的累計
    var st = NET.state, sc = st.v.score, list = st.who.map(function (w, i) { return { w: w, n: sc[i] | 0, on: NET.online(i) }; }), top = Math.max.apply(null, sc.map(function (x) { return x | 0; }));
    list.sort(function (a, b) { return b.n - a.n; });
    var win = list.filter(function (x) { return x.n === top; }).map(function (x) { return esc(x.w.name); });
    var late = st.seats.filter(function (s) { return !st.who.some(function (w) { return w.id === s.id; }); });
    return '<p class="dw-win">' + (top ? '🏆 ' + win.join('、') + '　' + top + ' 分' : '這局沒有人得分') + '</p><div class="st-seats dw-seats">' + list.map(function (x) {
      return '<div class="' + (top && x.n === top ? 'win' : '') + (x.on ? '' : ' off') + '">' + BR.avatarSVG(x.w.avatar, 40) + '<span>' + esc(x.w.name) + '</span><b>' + x.n + ' 分</b><small>第 ' + (1 + list.filter(function (y) { return y.n > x.n; }).length) + ' 名</small><small>' + (x.on ? '累計 ' + (st.total[x.w.id] | 0) : '離開了') + '</small></div>';
    }).join('') + late.map(function (s) { return '<div>' + BR.avatarSVG(s.avatar, 40) + '<span>' + esc(s.name) + '</span><small>下一局加入</small></div>'; }).join('') + '</div>';
  }
  function startHTML(text) {
    var st = NET.state, n = st.seats.filter(function (s) { return s.on; }).length;
    if (!NET.isHost()) return '<p>時間：<b>' + E.TIMES[st.time].name + '</b></p><p class="st-wait">' + (!st.joined ? '正在進房間…' : st.hostOff ? '房主斷線，等他回來…' : '等房主按開始') + '</p>';
    return '<div class="st-choices dw-time">' + Object.keys(E.TIMES).map(function (k) {
      var t = E.TIMES[k]; return '<button data-dw="time" data-v="' + k + '" aria-pressed="' + (st.time === k) + '">' + t.name + '<small>' + (t.draw ? '畫 ' + t.draw + ' 秒' : '慢慢畫') + '</small></button>'; }).join('') + '</div>' +
      '<button class="btn btn-pink" data-dw="start"' + (n < E.MIN ? ' disabled' : '') + '>' + (n < E.MIN ? '還差 ' + (E.MIN - n) + ' 個人' : text) + '</button>';
  }
  function showRoom() {
    S.page = 'room'; showPanel('<h2>' + esc(NET.state.roomName) + '</h2>' + seatsHTML() + startHTML('開始遊戲') + '<div class="st-voice"></div><div class="st-sub"><button data-dw="avatar">換人物</button><button data-dw="hall">離開房間</button></div>');
  }
  function showOver() {
    S.page = 'over'; showPanel('<h2>🎨 全部看完了！</h2>' + scoreHTML() + startHTML('再玩一局') + '<button class="btn btn-blue" data-dw="look">再看一次大家的圖</button><div class="st-voice"></div><div class="st-sub"><button data-dw="hall">離開房間</button></div>');
  }
  function onNet(why) {
    if (!S.active || !S.net) return;
    if (why === 'closed') { S.net = false; NET.leave(); idle(); showRooms(); return; }
    var st = NET.state;
    if (st.phase === 'room') { showRoom(); return; }
    if (why === 'page' && (S.mode === 'draw' || S.mode === 'pick')) return; // 別人的圖到了，不要打擾正在畫的人
    if (st.phase !== 'over') S.browse = false;
    update();
  }

  /* ---------- 進出與按鈕 ---------- */
  function idle() { S.key = S.seen = ''; S.ink = []; S.pic = null; S.look = 0; S.browse = false; setMode('wait'); html($('sk-task'), '<b>超級猜一猜</b>'); html($('sk-body'), ''); show('sk-time', false); show('sk-note', false); }
  function open() { S.active = true; BR.showScreen('sketch'); idle(); S.roomSig = ''; showRooms(); layout(); }
  function leave() {
    if (S.net) { S.net = false; NET.leave(); }
    hidePanel(); idle(); S.active = false; BR.backToHall();
  }
  function startNet() { S.net = true; S.page = 'room'; idle(); }
  function onAvatarChange() { if (S.active && S.net) NET.updateMe(); }
  function sure(b, text) { if (b.dataset.sure) return true; b.dataset.sure = '1'; b.textContent = text; return false; }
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
    else if (act === 'look') { S.browse = true; S.look = 0; hidePanel(); showPic(); }
    else if (act === 'close') { hidePanel(); if (NET.state.phase === 'over') showOver(); }
    else if (act === 'menu') menu();
    else if (act === 'rooms') showRooms();
    else if (act === 'help') help();
    else if (act === 'hurry-menu') { if (sure(b, '確定？再按一次')) { hidePanel(); NET.hurry(); } }
    else if (act === 'leave') { if (sure(b, NET.isHost() ? '會結束這一局，再按一次' : '確定離開？再按一次')) leave(); }
    else if (act === 'hall') leave();
  }
  function onBody(e) {
    var b = e.target.closest('[data-pick],[data-dw]'); if (!b) return;
    BR.ensureAudio(); BR.sfx('click');
    if (b.dataset.pick) NET.act('pick', { c: Number(b.dataset.pick) });
    else if (b.dataset.dw === 'reopen') NET.act('reopen');
    else if (b.dataset.dw === 'hurry') {
      if (S.sure) { S.sure = 0; NET.hurry(); return; }
      S.sure = 1; update(); clearTimeout(S.sureTimer); S.sureTimer = setTimeout(function () { S.sure = 0; if (S.mode === 'wait') update(); }, 4000);
    }
  }
  function bind() {
    buildTools();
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
    $('sk-react').innerHTML = NET.EMOS.map(function (e, i) { return '<button type="button" data-e="' + i + '" aria-label="表情">' + e + '</button>'; }).join('');
    $('sk-react').addEventListener('click', function (e) {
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
  window.SketchGame = { open: open, onAvatarChange: onAvatarChange, debug: function () { return S; } };
})();
