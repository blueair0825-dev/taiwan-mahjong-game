/* 妙語說書人 tale.js — 畫面：手牌、放大、說提示、投票、公布、房間。規則在 tale-engine.js，房間在 tale-net.js，錄音在 tale-rec.js */
(function () {
  'use strict';
  var E = window.TaleEngine, NET = window.TaleNet, REC = window.TaleRec, BR = window.__taleBridge;
  if (!E || !NET || !REC || !BR) return;
  var N = NET.state, R = REC.state, ART = 1, S = { active: false, page: '', panel: false, card: 0, speak: false, key: '', over: 0, game: 0, late: '', cards: '', box: '', loading: false }; // ART：圖有改才加 1
  function $(id) { return document.getElementById(id); }
  function name(i) { return i === N.me ? '我' : BR.esc((N.who[i] || {}).name || ''); }
  function king(svg, id) { return BR.hostAvatar(svg, id === N.hostId); } // 「房主」牌子放頭像下面
  function url(c) { return 'tale-cards/' + (c < 10 ? '0' : '') + c + '.jpg?v=' + ART; }
  function teller() { return !!N.v && N.me === N.v.st; }
  function myTell() { return N.phase === 'playing' && !!N.v && N.v.phase === 'tell' && teller(); }
  function mine() { return N.mine && NET.fresh() ? N.mine : null; }
  function show(id, on) { $(id).classList.toggle('hidden', !on); }

  /* ---------- 桌面：現在要看哪些圖 ---------- */
  function list() { // 每張：c 圖號、no 號碼、tag 下面的字、own 自己的、pick 選的、by 誰的、votes 誰投的
    var v = N.v, h = mine(); if (!v) return [];
    if (!v.table.length) { if (!h) return []; return h.out.map(function (c) { return { c: c, tag: teller() ? '我的題目' : '我出這張', pick: 1 }; }).concat(h.hand.map(function (c) { return { c: c }; })); }
    var my = h ? NET.myVote() : -1;
    return v.table.map(function (c, k) {
      var own = !!h && h.out.indexOf(c) >= 0, x = { c: c, k: k, no: k + 1, own: own }; if (v.phase === 'vote') { x.pick = my === k; x.tag = own ? (teller() ? '我的題目' : '我的圖') : x.pick ? '我投這張' : ''; return x; }
      x.by = v.by[k]; x.ans = x.by === v.st; x.votes = v.votes.map(function (t, i) { return t === k ? i : -1; }).filter(function (i) { return i >= 0; }); x.tag = (x.ans ? '★ ' : '') + (x.by === N.me ? '我' : (N.who[x.by] || {}).name || ''); return x;
    });
  }
  function can(x) { // 這張可以做什麼
    var v = N.v, h = mine(); if (N.phase !== 'playing' || !h || !x || NET.sending() && v.phase !== 'vote') return ''; if (v.phase === 'tell') return teller() ? 'tell' : ''; if (v.phase === 'play') return !v.done[N.me] && !x.pick && !teller() ? 'play' : '';
    return v.phase === 'vote' && !teller() ? (x.own ? 'own' : x.pick ? 'voted' : 'vote') : '';
  }
  function sentence() { // 上面那塊牌子：小字、大字
    var v = N.v, st = name(v.st), me = teller(), off = NET.off(v.st), wait = N.who.filter(function (_, i) { return !v.done[i] && NET.off(i) !== 1; }).length, need = E.need(v.n), h = mine();
    if (v.phase === 'tell') {
      if (me) return ['輪到你說故事', '先選一張圖']; var t = v.skip >= 0 ? (v.skip === N.me ? '時間到，這次先跳過你' : name(v.skip) + ' 這次先跳過') : '這輪的說書人';
      return [t, off === 2 ? st + ' 斷線了，等他回來' : off ? st + ' 不在，等一下換人' : N.talk === 1 ? '🎤 ' + st + ' 正在錄提示，等一下就能聽' : N.talk === 2 ? st + ' 說完了，快好了' : st + ' 在想提示'];
    }
    if (v.phase === 'play') return [me ? '你說完提示了' : st + ' 說完提示了', N.me < 0 ? '大家正在挑圖' : me ? '等大家出圖（還有 ' + wait + ' 人）' : v.done[N.me] ? '出好了，還有 ' + wait + ' 人在挑' : need > 1 ? '挑 2 張最像的圖' + (h && h.out.length ? '，還差 1 張' : '') : '挑一張最像的圖'];
    if (v.phase === 'vote') return [N.me < 0 || me ? '大家正在投票' : '點圖放大再投，不能投自己的', me ? '等大家投票（還有 ' + wait + ' 人）' : N.me >= 0 && v.done[N.me] ? '投好了，還有 ' + wait + ' 人（可以改）' : '猜猜哪張是' + st + (N.me >= 0 ? '的？' : '的')];
    var hit = 0, all = 0; v.votes.forEach(function (k) { if (k >= 0) { all++; if (v.by[k] === v.st) hit++; } });
    return ['★ 是 ' + st + ' 的圖', !all ? '沒有人投票' : hit === all ? '全部猜中！說書人 0 分' : !hit ? '沒人猜中！說書人 0 分' : hit + ' 個人猜中，說書人 3 分'];
  }
  function draw() {
    var v = N.v; if (!v || !S.active) return; var key = N.game + '/' + v.ply, shown = v.phase === 'show' || v.phase === 'over';
    if (key !== S.key) {
      var first = !S.key; S.key = key; S.beep = ''; if (S.speak) { S.speak = false; S.card = 0; } // 提示送出了（或時間到）：收起放大的圖，回到桌面
      if (R.state || R.clip) REC.reset(); S.speak = false;
      if (myTell()) { S.card = 0; BR.sfx('turn-mine'); } else if (v.phase === 'play' && !teller()) BR.sfx('turn-mine'); else if (v.phase === 'vote') BR.sfx('st-ten'); else if (v.phase === 'show' && !first) BR.sfx(N.me >= 0 && v.gain[N.me] ? 'b2-win' : 'b2-lose');
    }
    var box = $('tale'); box.dataset.mode = v.phase; box.dataset.n = v.n > 6 ? 'many' : 'few'; $('tl-round').textContent = '第 ' + v.round + ' 輪';
    $('tl-who').innerHTML = N.who.map(function (w, i) {
      var g = shown && v.gain[i] ? '<em>+' + v.gain[i] + '</em>' : (v.phase === 'play' || v.phase === 'vote') && i !== v.st && v.done[i] ? '<em>✓</em>' : '';
      return '<div class="tl-p' + (i === v.st ? ' st' : '') + (i === N.me ? ' me' : '') + (NET.off(i) ? ' off' : '') + '">' + king(BR.avatarSVG(w.avatar, 30, w.name), w.id) + '<b>' + name(i) + '</b><small>' + (NET.off(i) === 2 ? '斷線' : NET.off(i) ? '不在' : v.score[i] + '分') + '</small>' + (i === v.st ? '<u>說</u>' : '') + g + '</div>';
    }).join('');
    var t = sentence(); $('tl-clue').innerHTML = '<small>' + t[0] + '</small><b>' + t[1] + '</b>'; $('tl-clue').classList.toggle('mine', myTell()); cards(); foot(); zoom(); clock();
  }
  function cards() {
    var a = list(), box = $('tl-cards'), x = fit(box.clientWidth, box.clientHeight, a.length), sig = JSON.stringify([S.key, N.me, a, x, N.who.map(function (w) { return w.avatar; })]); if (sig === S.cards) return; S.cards = sig;
    if (!a.length) { box.innerHTML = '<p class="tl-none">' + (N.me < 0 ? '👀 觀戰中，下一局就能玩' : '發牌中…') + '</p>'; return; }
    box.innerHTML = a.map(function (c) {
      return '<button type="button" class="tl-card' + (c.own && N.v.phase === 'vote' ? ' own' : '') + (c.pick ? ' pick' : '') + (c.ans ? ' ans' : '') + '" data-c="' + c.c + '" aria-label="' + (c.no ? '第 ' + c.no + ' 張' : '圖卡') + BR.esc(c.tag || '') + '" style="width:' + x + 'px;height:' + Math.round(x * 1.5) + 'px"><img src="' + url(c.c) + '" alt="" draggable="false">' + (c.no ? '<span class="tl-no">' + c.no + '</span>' : '') +
        (c.votes && c.votes.length ? '<span class="tl-got">' + (x < 120 && c.votes.length > 3 ? '<i>' + c.votes.length + ' 票</i>' : c.votes.map(function (i) { return BR.avatarSVG(N.who[i].avatar, x < 62 ? 17 : x < 90 ? 20 : 28, N.who[i].name); }).join('')) + '</span>' : '') + (c.tag ? '<span class="tl-tag">' + BR.esc(c.tag) + '</span>' : '') + '</button>';
    }).join('');
  }
  function fit(w, h, n) { var best = 0; for (var c = 1; c <= n; c++) { var r = Math.ceil(n / c), x = Math.min(Math.floor((w - 2) / c) - 6, Math.floor((h / r - 6) / 1.5)); if (x > best) best = x; } return Math.max(40, Math.min(best, 300)); }
  function voiceOn() { return !!(BR.state.voice && BR.state.voice.on); }
  function replayHTML() {
    var c = N.clip, v = N.v; if (N.phase !== 'playing' || !v || v.phase === 'tell' || teller() && !c) return ''; if (!c) return '<span>' + (v.phase === 'show' ? '' : '這輪沒有錄音，忘了就請他再說一次') + '</span>';
    if (c.bad) return ''; return '<button type="button" class="tl-again' + (R.playing ? ' on' : '') + '" data-tl="again"' + (c.url ? '' : ' disabled') + '>' + (!c.url ? '錄音傳送中…' : R.playing ? '■ 停止' : S.heard === c.url ? '▶ 再聽一次' : '▶ 聽提示') + '</button>' + (R.playing ? '<span>' + (voiceOn() ? '正在重聽，聊天先靜音' : '正在重聽') + '</span>' : '');
  }
  function lostText() { return BR.lostText(N.lost); }
  function foot() {
    var v = N.v, h = '', host = NET.isHost(), play = N.phase === 'playing';
    if (N.lost) h = '<span class="tl-lost">' + lostText() + '</span>'; else {
      h = replayHTML(); if (NET.sending() && v.phase !== 'vote') h += '<span>送出中…</span>'; else if (!h && v.phase === 'tell' && N.me >= 0) h = '<span>' + (teller() ? '點圖放大，選好再出題' : '可以先點圖放大看看') + '</span>';
      if (play && v.phase === 'show') h += host ? '<button type="button" class="tl-go" data-tl="next">' + (Math.max.apply(null, v.score) >= E.GOAL ? '看結果 ▶' : '下一輪 ▶') + '</button>' : '<span>等一下就換下一輪</span>';
      else if (N.phase === 'over') h = '<button type="button" class="tl-go" data-tl="over">看結果</button>';
      else if (play && host && v.time === 'free' && !(v.phase === 'tell' && teller())) h += '<button type="button" class="tl-skip" data-tl="skip">跳過</button>';
    }
    if (h !== S.foot) { S.foot = h; $('tl-foot').innerHTML = h; }
  }
  function clock() {
    var v = N.v, t = Math.ceil(NET.left() / 1000), on = N.phase === 'playing' && !!v && v.phase !== 'show' && t > 0 && (v.phase !== 'tell' || teller() || t <= 10), low = on && (t <= 10 || myTell() && t <= 30), el = $('tl-time');
    el.textContent = on ? t : ''; el.classList.toggle('low', low); if (!v || N.phase !== 'playing') return; var talking = R.state === 'on' || R.state === 'ask';
    if (myTell()) { var hurry = on && t <= 30 && !R.state; if (hurry !== S.hurry) { S.hurry = hurry; if (S.speak) zoom(); } if (hurry) $('tl-clue').innerHTML = '<small>剩 ' + t + ' 秒</small><b>快想一個提示！</b>'; }
    if (on && (t === 10 || t === 4) && !talking && S.beep !== t && (myTell() || !v.done[N.me] && N.me >= 0 && !teller())) { S.beep = t; BR.sfx('turn-mine'); }
    if (myTell() && N.due && NET.left() === 0) S.late = S.key;
    if (myTell() && S.late === S.key && S.card && (R.state === 'done' || R.state === 'free')) sendTell(); // 時間到：說完還沒送的，自動送出
  }

  /* ---------- 放大看圖、說提示 ---------- */
  function zoom() {
    var a = list(), k = -1; a.forEach(function (x, i) { if (x.c === S.card) k = i; }); var on = k >= 0 && !!S.card; if (!on) { S.card = 0; S.speak = false; } show('tl-big', on); if (!on) { S.box = ''; Z.key = ''; return; }
    var x = a[k], do_ = can(x), title = '第 ' + (k + 1) + ' 張，共 ' + a.length + ' 張', say = '', left = '再看看', right = '', act = 'yes', third = '', dead = false, top = '';
    if (S.speak && do_ !== 'tell') S.speak = false;
    if (S.speak) {
      var s = R.state; title = '說出你的提示'; left = '';
      if (!s) { say = S.hurry ? '快想一個提示！<small>說什麼都可以，最多 10 秒</small>' : '想好了再按「開始說」<small>一個詞、一句話、唱一句歌都可以，最多 10 秒</small>'; left = '換一張圖'; right = '🎤 開始說'; act = 'talk'; }
      else if (s === 'ask') { say = '等麥克風…<small>手機問要不要用麥克風，請按允許</small>'; right = '等一下'; dead = true; }
      else if (s === 'on') { say = '<b class="tl-red">🔴 正在錄音，剩 <span id="tl-sec">' + REC.left() + '</span> 秒</b><small>聊天先靜音了，大聲說出你的提示</small>'; right = '我說完了'; act = 'stop'; }
      else if (s === 'free') { say = '🎤 直接大聲說給大家聽<small>沒有麥克風，這次不能重聽</small>'; right = '我說完了'; act = 'send'; }
      else if (s === 'work') { say = '整理錄音…'; right = '等一下'; dead = true; }
      else { say = R.clip ? '說好了！要送出嗎？<small>可以先聽一次，不滿意就重說</small>' : '沒有錄到聲音<small>聊天聽不到你剛剛說的，請重說一次</small>'; left = '重說'; right = '送出'; act = 'send'; if (R.clip) third = R.playing ? '■ 停止' : '▶ 聽一次'; top = '換一張圖'; }
      if (NET.sending()) { right = '送出中…'; dead = true; left = ''; third = ''; top = ''; }
    } else if (x.votes) title = BR.esc(x.tag) + ' 的圖' + (x.votes.length ? '：' + x.votes.map(name).join('、') + ' 投這張' : '，沒有人投');
    else { right = { tell: '用這張出題', play: '出這張', vote: '投這張', own: '自己的不能投', voted: '已經投這張' }[do_] || ''; dead = do_ === 'own' || do_ === 'voted'; if (x.no) title = '第 ' + x.no + ' 張，共 ' + a.length + ' 張'; }
    if (N.lost) title = '<span class="tl-lost">' + lostText() + '</span>'; // 放大圖、錄音時也看得到
    var sig = JSON.stringify([x.c, title, say.replace(/>\d+</, '><'), left, right, third, top, dead, S.speak]); zoomKey(x.c + '/' + S.speak); if (sig === S.box) { size(); return; } S.box = sig;
    $('tl-big').innerHTML = '<h3>' + (top ? '<button type="button" data-tl="swap">' + top + '</button>' : '') + '<span>' + title + '</span><button type="button" class="hidden" id="tl-fit" data-tl="fit">回原比例</button></h3><div class="tl-pic" id="tl-pic"><div id="tl-one"><img src="' + url(x.c) + '" alt="" draggable="false"></div>' + (S.speak || a.length < 2 ? '' : '<button type="button" class="tl-ar l" data-tl="prev" aria-label="上一張">◀</button><button type="button" class="tl-ar r" data-tl="more" aria-label="下一張">▶</button>') + '</div>' +
      (say ? '<div class="tl-say">' + say + '</div>' : '') + (third ? '<div class="tl-row"><button type="button" class="blue" data-tl="hear">' + third + '</button></div>' : '') + '<div class="tl-row">' + (left ? '<button type="button" class="cream" data-tl="' + (left === '重說' ? 'redo' : left === '換一張圖' ? 'swap' : 'shut') + '">' + left + '</button>' : '') + (right ? '<button type="button" class="green" data-tl="' + act + '"' + (dead ? ' disabled' : '') + '>' + right + '</button>' : '') + '</div>'; size();
  }
  /* 雙指放大、拖曳：Z.s 倍數，Z.x、Z.y 位移。換一張圖、關掉就回原比例 */
  var Z = { s: 1, x: 0, y: 0, key: '', p: {} };
  function zoomKey(k) { if (Z.key !== k) { Z.key = k; Z.s = 1; Z.x = Z.y = 0; } }
  function place() {
    var p = $('tl-pic'), d = $('tl-one'); if (!p || !d) return; if (Z.s < 1.03) { Z.s = 1; Z.x = Z.y = 0; }
    var mx = Math.max(0, (d.offsetWidth * Z.s - p.clientWidth) / 2), my = Math.max(0, (d.offsetHeight * Z.s - p.clientHeight) / 2), big = Z.s > 1;
    Z.x = Math.max(-mx, Math.min(mx, Z.x)); Z.y = Math.max(-my, Math.min(my, Z.y));
    d.style.transform = big ? 'translate(' + Z.x + 'px,' + Z.y + 'px) scale(' + Z.s + ')' : ''; p.classList.toggle('zoomed', big); show('tl-fit', big);
  }
  function onPinch(e) {
    var P = Z.p, t = e.type, ids = Object.keys(P);
    if (t === 'pointerdown') {
      if (e.isPrimary) { P = Z.p = {}; ids = []; } if (!e.target.closest('#tl-pic') || e.target.closest('button') || ids.length > 1) return;
      P[e.pointerId] = { x: e.clientX, y: e.clientY }; try { $('tl-big').setPointerCapture(e.pointerId); } catch (x) {} return; // 畫面重畫也不會斷掉
    }
    if (!P[e.pointerId]) return; if (t !== 'pointermove') { delete P[e.pointerId]; return; }
    var pic = $('tl-pic'); if (!pic) return; var q = pic.getBoundingClientRect(), cx = q.left + q.width / 2, cy = q.top + q.height / 2, o = ids.filter(function (i) { return i !== String(e.pointerId); })[0], a = P[e.pointerId], b = { x: e.clientX, y: e.clientY };
    if (o) { var w = P[o], d0 = Math.hypot(a.x - w.x, a.y - w.y) || 1, s = Math.max(1, Math.min(5, Z.s * Math.hypot(b.x - w.x, b.y - w.y) / d0)), r = s / Z.s; // 兩指中間的那一點跟著手指走
      Z.x = (b.x + w.x) / 2 - cx - ((a.x + w.x) / 2 - cx - Z.x) * r; Z.y = (b.y + w.y) / 2 - cy - ((a.y + w.y) / 2 - cy - Z.y) * r; Z.s = s;
    } else if (Z.s > 1) { Z.x += b.x - a.x; Z.y += b.y - a.y; } P[e.pointerId] = b; if (o || Z.s > 1) place();
  }
  function size() { var p = $('tl-pic'); if (!p) return; var w = Math.max(60, Math.min(p.clientWidth - 8, Math.floor((p.clientHeight - 8) / 1.5), 620)), d = $('tl-one'); d.style.width = w + 'px'; d.style.height = Math.round(w * 1.5) + 'px'; place(); }
  function turn(by) { var a = list(), k = -1; a.forEach(function (x, i) { if (x.c === S.card) k = i; }); if (k < 0 || S.speak) return; S.card = a[(k + by + a.length) % a.length].c; BR.sfx('click'); zoom(); }
  function yes() {
    var x = list().filter(function (c) { return c.c === S.card; })[0], a = can(x); if (a === 'tell') { S.speak = true; draw(); return; }
    if (a === 'play' && NET.act('play', { c: x.c }) || a === 'vote' && NET.act('vote', { k: x.k })) { BR.sfx('b2-select'); S.card = 0; } draw();
  }
  function sendTell() { REC.stopPlay(); if (NET.sending()) return; var c = R.clip; if (NET.tell(S.card, c ? { data: c.data, type: c.type } : null)) BR.sfx('b2-select'); draw(); }
  function onRec() {
    if (!S.active) return; if (myTell()) { var t = { ask: 1, on: 1, free: 1, done: 2, work: 2 }[R.state] || 0; if (t !== N.myTalk && !NET.sending()) NET.talk(t); } if (N.v && N.phase !== 'room') { zoom(); foot(); }
  }
  function onTable(e) {
    var b = e.target.closest('[data-tl]'); if (!b || b.disabled) return; var a = b.dataset.tl; BR.ensureAudio();
    if (a === 'again') { if (N.clip) { S.heard = N.clip.url; REC.play(N.clip.url, N.clip.blob); } return; } if (a === 'hear') { if (R.clip) REC.play(R.clip.url); return; } if (a === 'talk' || a === 'redo') { if (myTell()) REC.start(); return; }
    if (a === 'stop') { REC.stop(); return; } if (a === 'send') { if (R.state === 'free') REC.stop(); if (myTell()) sendTell(); return; } if (a === 'yes') { yes(); return; } if (a === 'prev') { turn(-1); return; } if (a === 'more') { turn(1); return; }
    BR.sfx('click'); if (a === 'fit') { Z.s = 1; place(); } else if (a === 'shut') { S.card = 0; zoom(); } else if (a === 'swap') { REC.reset(); S.speak = false; S.card = 0; draw(); } else if (a === 'over') showOver(); else if (a === 'next') NET.skip();
    else if (a === 'skip') { if (S.sure !== S.key) { S.sure = S.key; b.textContent = '再按一次跳過'; } else NET.skip(); }
  }

  /* ---------- 面板 ---------- */
  function showPanel(html) {
    var bar = $('voice-bar-tale'); $('tl-voice-home').appendChild(bar); $('tl-panel').innerHTML = '<div class="st-card">' + html + '</div>';
    var slot = $('tl-panel').querySelector('.st-voice'); if (slot) slot.appendChild(bar); show('tl-panel', true); S.panel = true;
  }
  function hidePanel() { $('tl-voice-home').appendChild($('voice-bar-tale')); show('tl-panel', false); S.panel = false; S.page = ''; }
  function blank() { if (N.v && N.mode) return; ['tl-who', 'tl-clue', 'tl-cards', 'tl-foot', 'tl-time', 'tl-round', 'tl-big'].forEach(function (i) { $(i).innerHTML = ''; }); show('tl-big', false); S.key = S.cards = S.foot = S.box = S.late = ''; S.card = 0; S.speak = false; REC.reset(); }
  function showReady() {
    S.page = 'ready'; blank();
    showPanel('<h2>妙語說書人</h2><p>看圖說一句提示，猜猜哪張是說書人的圖。<br>3～8 個人，每人一支手機。</p>' + (NET.saved() ? '<button class="btn btn-mint" data-tp="resume">▶ 回到剛剛的房間</button>' : '') + '<button class="btn btn-mint btn-multi" data-tp="rooms">多人遊玩</button>' +
      '<div class="st-sub"><button data-tp="help">玩法說明</button><button data-tp="avatar">換人物</button></div><div class="st-sub"><button data-tp="hall">回大廳</button></div>');
  }
  function help(back) {
    S.page = 'help';
    showPanel('<h2>玩法說明</h2><div class="st-help tl-help"><p><b>1. 說書人</b>選一張圖，用<b>說的</b>出提示。會錄音（最多 10 秒），錄的時候只有說書人靜音，大家可以繼續聊天；送出後按「聽提示」，可以重聽。</p><p><b>2. 其他人</b>從手牌挑一張最像的圖。3 個人玩的時候，每人出 2 張。</p><p><b>3. 投票：</b>圖洗牌後排出來，猜哪張是說書人的，不能投自己的。</p>' +
      '<p><b>4. 算分：</b>有人猜中、有人沒猜中，說書人和猜中的人各 3 分。<b>全部猜中或都沒猜中，說書人 0 分</b>，其他人各 2 分。你的圖騙到一票，多 1 分。</p><p>所以提示不能太明顯，也不能太難猜。<b>先到 30 分的人贏。</b></p><p>錄音會經過網路傳給大家，這輪結束就刪掉。</p></div><button class="btn btn-pink" data-tp="' + back + '">知道了</button>');
  }
  function menu() {
    if (N.phase !== 'playing') return; S.page = 'menu'; S.boss = N.hostId;
    showPanel('<h2>選單</h2>' + BR.hostLine(N) + '<button class="btn btn-pink" data-tp="close">繼續玩</button><div class="st-voice"></div>' + '<div class="st-sub"><button data-tp="music">音樂：' + (BR.state.musicOn ? '開' : '關') + '</button><button data-tp="sfx">音效：' + (BR.state.sfxOn ? '開' : '關') + '</button></div>' +
      '<div class="st-sub"><button data-tp="help">玩法說明</button>' + (NET.isHost() ? '<button data-tp="stop">結束這一局</button>' : '') + '</div><div class="st-sub"><button data-tp="hall">' + (NET.isHost() ? BR.hasOthers(N) ? '離開（換別人當房主）' : '關閉房間' : '離開房間') + '</button></div>'); BR.updateVoiceUI();
  }
  function showRooms() {
    S.page = 'rooms'; var rs = NET.rooms();
    showPanel('<h2>多人遊玩</h2><p>要 3～8 個人。</p><div class="st-rooms">' + (rs.length ? rs.map(function (r) { var full = r.humans >= E.MAX;
      return '<div><span><b>' + BR.esc(r.name) + '</b>' + r.humans + ' 人・' + (r.playing ? '正在玩' : '等人加入') + '</span><button data-tp="join" data-room="' + BR.esc(r.roomId) + '"' + (full ? ' disabled' : '') + '>' + (full ? '滿了' : r.playing ? '進去看' : '加入') + '</button></div>';
    }).join('') : BR.linked() ? '<p>現在沒有房間，開一間等家人進來吧。<br>房主的手機要停在房間畫面、不要關螢幕，這裡才看得到。</p>' : '<p><b>連線中，等一下…</b><br>連上後房間會自己出現；等很久都沒有，請把遊戲關掉重開。</p>') +
      '</div><button class="btn btn-mint" data-tp="create">開新房間</button><div class="st-sub"><button data-tp="ready">返回</button></div>');
  }
  function onRooms() {
    var rs = NET.rooms(), el = $('hall-tale-meta'); if (el) el.textContent = rs.length ? rs.length + ' 間房間・可以加入' : '';
    if (!S.active || S.page !== 'rooms' || N.mode) return; var sig = JSON.stringify(rs.map(function (r) { return [r.roomId, r.name, r.humans, r.playing]; }).concat(BR.linked())); if (sig !== S.roomSig) { S.roomSig = sig; showRooms(); }
  }
  function seatsHTML() { return '<div class="st-seats tl-list">' + N.seats.map(function (s) { return '<div class="' + (s.on ? '' : 'off') + '">' + king(BR.avatarSVG(s.avatar, 34, s.name), s.id) + '<span>' + BR.esc(s.name) + '</span><small>' + (!s.on ? '斷線' : '準備好了') + '</small></div>'; }).join('') + '</div>'; }
  function startHTML(text) {
    var n = N.seats.filter(function (s) { return s.on; }).length, T = E.TIMES, k = N.time, t = T[k], tip = k === 'free' ? '不倒數，太久沒動，房主可以按「跳過」' : '說書人 ' + t.tell + ' 秒・出圖 ' + t.play + ' 秒・投票 ' + t.vote + ' 秒';
    if (!NET.isHost()) return '<p class="tl-note">時間：' + t.name + '（' + tip + '）</p><p class="st-wait">' + (!N.joined ? '正在進房間…' : N.lost ? lostText() : n < E.MIN ? '還差 ' + (E.MIN - n) + ' 個人' : '等房主按開始') + '</p>';
    return '<div class="st-choices tl-times">' + Object.keys(T).map(function (x) { return '<button data-tp="time" data-v="' + x + '" aria-pressed="' + (k === x) + '">' + T[x].name + '</button>'; }).join('') + '</div><p class="tl-note">' + tip + '</p><button class="btn btn-pink" data-tp="start"' + (n < E.MIN ? ' disabled' : '') + '>' + (n < E.MIN ? '還差 ' + (E.MIN - n) + ' 個人' : text) + '</button>' + BR.awakeHint();
  }
  function showRoom() { S.page = 'room'; blank(); preload(); showPanel('<h2>' + BR.esc(N.roomName) + '</h2>' + seatsHTML() + startHTML('開始遊戲') + '<div class="st-voice"></div>' + '<div class="st-sub"><button data-tp="help">玩法說明</button><button data-tp="avatar">換人物</button></div><div class="st-sub"><button data-tp="hall">離開房間</button></div>'); BR.updateVoiceUI(); }
  function showOver() {
    var v = N.v; if (!v || v.phase !== 'over') return; S.page = 'over'; var rk = E.ranks(v.score), win = N.who.map(function (_, i) { return i; }).filter(function (i) { return rk[i] === 1; });
    showPanel('<h2>🏆 ' + win.map(name).join('、') + ' 贏了！</h2><p class="tl-note">先到 ' + E.GOAL + ' 分，一共玩了 ' + v.round + ' 輪</p><div class="st-rank tl-rank">' + N.who.map(function (_, i) { return i; }).sort(function (a, b) { return rk[a] - rk[b]; }).map(function (i) { return '<div' + (i === N.me ? ' class="me"' : '') + '><i>' + rk[i] + '</i>' + king(BR.avatarSVG(N.who[i].avatar, 28, N.who[i].name), N.who[i].id) + '<span>' + name(i) + '</span><small>' + v.score[i] + ' 分</small></div>'; }).join('') + '</div>' +
      startHTML('再玩一局') + '<div class="st-voice"></div>' + '<div class="st-sub"><button data-tp="peek">看最後一輪</button><button data-tp="hall">離開房間</button></div>'); BR.updateVoiceUI();
  }
  function onNet(why) {
    if (!S.active || !N.mode) return; if (why === 'closed') { NET.leave(); showReady(); return; } if (why === 'leave') { leave(); return; } // 等房主時，在框裡按了離開
    if (N.phase === 'room') { if (S.page !== 'help') showRoom(); return; }
    if (N.phase === 'playing') { preload(); if (S.game !== N.game || (S.page && S.page !== 'menu' && S.page !== 'help')) { S.game = N.game; hidePanel(); } else if (S.page === 'menu' && S.boss !== N.hostId) menu(); draw(); return; }
    draw(); if (S.over !== N.game) { S.over = N.game; BR.sfx(N.me >= 0 && E.ranks(N.v.score)[N.me] === 1 ? 'b2-win' : 'b2-lose'); showOver(); } else if (S.page === 'over') showOver();
  }
  /* 進房間後慢慢把圖都抓好，之後翻牌不用等 */
  function preload() { if (S.loading) return; S.loading = true; var c = 0, next = function () { if (++c > E.CARDS || !N.mode) { S.loading = c > E.CARDS; return; } fetch(url(c)).then(function (r) { return r.ok ? r.blob() : null; }).catch(function () {}).then(function () { setTimeout(next, 60); }); }; setTimeout(next, 1500); }

  /* ---------- 進出與按鈕 ---------- */
  function open() { S.active = true; BR.showScreen('tale'); S.over = 0; S.game = 0; S.key = ''; showReady(); }
  function leave() { REC.reset(); NET.leave(); hidePanel(); blank(); S.active = false; BR.backToHall(); }
  function goBack() { if (!N.mode) showReady(); else if (N.phase === 'room') showRoom(); else if (N.phase === 'over') showOver(); else hidePanel(); }
  function onPanel(b) {
    var a = b.dataset.tp;
    if (a === 'avatar') { BR.openAvatarPicker(); return; } if (a === 'music') { BR.toggleMusic(); menu(); return; } if (a === 'sfx') { BR.toggleSfx(); menu(); return; }
    BR.ensureAudio(); BR.sfx('click');
    if (a === 'rooms') { S.roomSig = ''; showRooms(); } else if (a === 'create') { S.game = 0; S.over = 0; NET.create(); }
    else if (a === 'join') { var r = NET.rooms().filter(function (x) { return x.roomId === b.dataset.room; })[0]; if (!r) { BR.toast('這個房間剛剛關掉了'); showRooms(); } else { S.game = 0; S.over = 0; NET.join(r); } }
    else if (a === 'resume') { S.game = 0; S.over = 0; if (!NET.resume()) showReady(); }
    else if (a === 'time') NET.setTime(b.dataset.v); else if (a === 'start') NET.start(); else if (a === 'close' || a === 'peek') { hidePanel(); draw(); }
    else if (a === 'ready') showReady(); else if (a === 'menu') menu(); else if (a === 'back') goBack(); else if (a === 'help') help(S.page === 'menu' ? 'menu' : 'back');
    else if (a === 'stop' || a === 'hall') {
      if (N.mode && N.phase === 'playing' && (N.me >= 0 || NET.isHost()) && !b.dataset.sure) { b.dataset.sure = '1'; b.textContent = a === 'stop' ? '不算輸贏，再按一次' : NET.isHost() ? (BR.hasOthers(N) ? '會換別人當房主，再按一次' : '房間會關掉，再按一次') : '確定離開？再按一次'; return; }
      if (a === 'stop') { S.page = ''; NET.stop(); } else leave();
    }
  }
  function resize() { if (!S.active || !N.v) return; cards(); size(); }
  function bind() {
    $('btn-enter-tale').addEventListener('click', function () { BR.ensureAudio(); BR.sfx('click'); open(); });
    $('tl-menu').addEventListener('click', function () { BR.sfx('click'); if (N.phase === 'over') showOver(); else menu(); });
    $('tl-voice').addEventListener('click', function () { BR.sfx('click'); if (voiceOn()) BR.openVoiceMap(); else if (N.phase === 'over') showOver(); else menu(); }); // 語音沒開：打開選單，裡面有開啟的按鈕
    $('tl-cards').addEventListener('click', function (e) { var b = e.target.closest('[data-c]'); if (!b) return; BR.sfx('click'); S.card = Number(b.dataset.c); S.speak = false; zoom(); });
    $('tl-big').addEventListener('click', onTable); $('tl-foot').addEventListener('click', onTable);
    $('tl-panel').addEventListener('click', function (e) { var b = e.target.closest('[data-tp]'); if (b) onPanel(b); });
    var x0 = null; $('tl-big').addEventListener('touchstart', function (e) { x0 = e.touches.length === 1 && Z.s === 1 ? e.touches[0].clientX : null; }, { passive: true });
    $('tl-big').addEventListener('touchend', function (e) { var d = x0 === null ? 0 : e.changedTouches[0].clientX - x0; x0 = null; if (Math.abs(d) > 45) turn(d > 0 ? -1 : 1); });
    ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'].forEach(function (k) { $('tl-big').addEventListener(k, onPinch); });
    $('tl-big').addEventListener('touchmove', function (e) { if (e.cancelable && e.target.closest('#tl-pic')) e.preventDefault(); }, { passive: false }); // 不要變成放大整個網頁
    $('tale').addEventListener('error', function (e) { var i = e.target; if (i.tagName !== 'IMG' || Number(i.dataset.try) > 4) return; i.dataset.try = Number(i.dataset.try || 0) + 1; setTimeout(function () { if (i.isConnected) i.src = i.src.replace(/&r=\d+$/, '') + '&r=' + i.dataset.try; }, 1500); }, true); // 圖沒載到就再試
    window.addEventListener('resize', function () { resize(); setTimeout(resize, 300); });
    setInterval(function () { if (!S.active || N.phase !== 'playing') return; clock(); foot(); var s = $('tl-sec'); if (s) s.textContent = REC.left(); }, 250);
    setInterval(function () { if (!N.mode) onRooms(); }, 2000); N.onChange = onNet; N.onRooms = onRooms; N.onDrop = REC.stopPlay; R.onChange = onRec;
  }
  bind();
  window.Tale = { open: open, joinRoom: function (id) { open(); onPanel({ dataset: { tp: 'join', room: id } }); }, back: function (same) { open(); onPanel({ dataset: { tp: same ? 'resume' : 'create' } }); }, onAvatarChange: function () { if (S.active && N.mode) NET.updateMe(); }, debug: function () { return S; } };
})();
