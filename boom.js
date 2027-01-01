/* 爆炸貓 boom.js — 畫面：出牌、摸牌、喊休想、放炸彈、房間。規則在 boom-engine.js，房間在 boom-net.js，牌面在 boom-cards.js */
(function () {
  'use strict';
  var E = window.BoomEngine, NET = window.BoomNet, BR = window.__boomBridge, card = window.BoomCards && window.BoomCards.card;
  if (!E || !NET || !BR || !card) return;
  var N = NET.state, PREF = 'catmj-boom-pref', LV = { easy: '簡單', normal: '普通', hard: '厲害' }, C = E.CARDS;
  var ACT = { pair: '兩張一樣', three: '三張一樣', five: '五張不同' };
  var S = { active: false, page: '', panel: false, sel: '', ask: null, at: 0, askAt: '', seen: 0, note: 0, ply: -1 };
  function $(id) { return document.getElementById(id); }
  function pref() { var p; try { p = JSON.parse(localStorage.getItem(PREF)); } catch (e) {} p = p || {}; return { ai: Math.max(1, Math.min(4, Math.floor(p.ai) || 3)), level: E.normLevel(p.level), slow: Math.max(1, Math.min(3, Math.floor(p.slow) || 2)) }; }
  function setPref(o) { try { localStorage.setItem(PREF, JSON.stringify(Object.assign(pref(), o))); } catch (e) {} }
  function name(i) { return i === N.me ? '我' : BR.esc((N.who[i] || {}).name || ''); }
  function you(i) { return i === N.me ? '你' : name(i); }
  function act(t) { return ACT[t] || (E.known(t) ? C[t][0] : ''); }
  function hand() { return N.sec ? N.sec.hand : []; }
  function alive() { return N.me >= 0 && !!N.v && !!N.v.alive[N.me]; }
  function my(phase) { return N.phase === 'playing' && !!N.v && N.v.phase === phase && E.actor(N.v) === N.me && alive() && !NET.auto() && !!N.sec && !NET.needHand(); }
  function mayNope() { return N.phase === 'playing' && !!N.v && alive() && !NET.auto() && E.canNope(N.v, hand(), N.me); }
  function busy() { return N.sent && Date.now() - N.sent < 3000; }
  function targets() { var v = N.v; return N.who.map(function (w, i) { return i; }).filter(function (i) { return i !== N.me && v.alive[i] && v.cnt[i] > 0; }); }

  /* ---------- 牌桌 ---------- */
  function draw() {
    if (BR.seatWatch && N.seats) BR.seatWatch(N.seats);
    var v = N.v, box = $('boom'); if (!v || !S.active) return;
    if (v.ply !== S.ply) { S.ply = v.ply; if (!my('play')) S.ask = null; }
    if (S.sel && hand().indexOf(S.sel) < 0) S.sel = '';
    news(v); var turn = E.actor(v);
    box.dataset.mode = v.phase; box.dataset.n = v.n;
    $('bm-seats').innerHTML = N.who.map(function (w, i) {
      var dead = !v.alive[i];
      return '<div class="bm-seat' + (i === N.me ? ' me' : '') + (turn === i && !dead ? ' turn' : '') + (dead ? ' dead' : '') + '">' + BR.hostAvatar(BR.avatarSVG(w.avatar, 32, w.name), N.mode !== 'solo' && w.id === N.hostId, !dead && NET.off(i)) + '<b>' + name(i) + '</b><small>' + (dead ? '出局' : v.cnt[i] + ' 張') + '</small></div>';
    }).join('');
    $('bm-cards').innerHTML = '<div class="bm-pile">' + card('back') + '<small>剩 ' + v.deck + ' 張</small></div><div class="bm-pile" id="bm-top">' + shown(v) + '</div>';
    $('bm-msg').innerHTML = '<p class="bm-big">' + message(v) + '</p>' + (v.phase === 'play' && v.log.length ? '<p class="bm-last">' + v.log.slice(-2).map(line).filter(Boolean).join('<br>') + '</p>' : '') +
      '<p class="bm-left">💣 牌堆裡還有 ' + (v.phase === 'bomb' ? v.bombs - 1 : v.phase === 'boom' ? v.bombs - 1 : v.bombs) + ' 隻爆炸貓</p>' + peek();
    boomShow(v); low(v); clock();
  }
  function shown(v) { // 右邊那疊：剛出的牌
    if (v.phase === 'bomb' || v.phase === 'boom') return card('bomb', 'shake') + '<small>&nbsp;</small>';
    var a = v.phase === 'nope' ? (v.pend.n ? ['nope'] : v.pend.cards.slice(0, 5)) : v.top ? [v.top] : [];
    return a.length ? '<span class="bm-fan">' + a.map(function (k) { return card(k); }).join('') + '</span><small>' + (v.phase === 'nope' ? '剛出的' : '出過的牌') + '</small>' : '<span class="bm-card none"></span><small>還沒人出牌</small>';
  }
  function message(v) {
    var a = v.pend;
    if (v.phase === 'nope') {
      if (a.n) return you(a.last) + '喊<b class="no">休想！</b><br>' + (a.n % 2 ? you(a.p) + '的「' + act(a.t) + '」被擋掉了' : '「' + act(a.t) + '」又有效了');
      return you(a.p) + '出了<b>「' + act(a.t) + '」</b>' + (a.to >= 0 ? '<br>' + (a.t === 'favor' ? '請 ' + you(a.to) + ' 給一張牌' : a.t === 'three' ? '跟 ' + you(a.to) + ' 要「' + C[a.want][0] + '」' : '要抽 ' + you(a.to) + ' 一張牌') : a.want ? '<br>要拿回「' + C[a.want][0] + '」' : '');
    }
    if (NET.auto() && E.actor(v) === N.me && v.phase !== 'bomb') return '電腦正在幫你想…';
    if (v.phase === 'give') return v.give.p === N.me ? '選一張牌給 ' + name(v.give.to) : '等 ' + name(v.give.p) + ' 選一張牌<br>給 ' + you(v.give.to);
    if (v.phase === 'bomb') return you(v.turn) + '摸到<b class="no">爆炸貓！</b><br>' + (v.turn === N.me ? '還好你有「拆除」' : '有「拆除」，正在偷放炸彈');
    if (v.phase === 'boom') return you(v.turn) + '摸到<b class="no">爆炸貓！</b>'; if (v.phase === 'over') return name(v.winner) + ' 贏了！';
    if (NET.off(v.turn) === 2) return name(v.turn) + ' 斷線了<br>等他回來…';
    return v.turn === N.me ? '輪到你了' + (v.left > 1 ? '，要玩 ' + v.left + ' 回合' : '') : '等 ' + name(v.turn) + ' ' + (BR.paceThink ? BR.paceThink() : '思考中') + '…已等 ' + (BR.thinkSecs ? BR.thinkSecs('boom/' + N.round + '/' + v.ply + '/' + v.turn) : 0) + ' 秒' + (v.left > 1 ? '<br>他要玩 ' + v.left + ' 回合' : '');
  }
  function line(l) {
    var t = l[1], p = you(l[2]), q = l[3] >= 0 ? you(l[3]) : '', k = l[4];
    if (t === 'draw') return p + '摸了一張牌'; if (t === 'defused') return p + '拆掉炸彈，偷偷放回去了'; if (t === 'off') return p + '的「' + act(k) + '」被擋掉了';
    if (t === 'none') return k === 'three' ? q + '沒有那張牌' : q + '沒有牌了'; if (t !== 'did') return '';
    return k === 'skip' ? p + '跳過，不用摸牌' : k === 'attack' ? p + '攻擊 ' + q : k === 'shuffle' ? p + '把牌堆洗過了' : k === 'future' ? p + '偷看了最上面 3 張' : k === 'favor' ? q + '給了' + p + '一張牌' : k === 'pair' ? p + '抽走' + q + '一張牌' : k === 'three' ? p + '跟' + q + '要到牌了' : k === 'five' ? p + '從出過的牌拿回一張' : '';
  }
  function peek() {
    var a = N.sec && alive() && N.sec.peek; if (!a || !a.length) return '';
    return '<div class="bm-peek"><small>你偷看到（左邊先摸到）</small><span>' + a.map(function (k) { return card(k); }).join('') + '</span></div>';
  }
  /* 新發生的事：聲音、我摸到什麼 */
  function news(v) {
    var fresh = v.log.filter(function (l) { return l[0] > S.seen; }), last = fresh[fresh.length - 1], n = N.sec && N.sec.note;
    if (last) {
      var t = last[1], first = !S.seen; S.seen = last[0];
      if (!first || fresh.length < 3) BR.sfx(t === 'nope' ? 'b2-warn-one' : t === 'boom' ? 'st-over' : t === 'bomb' ? 'heartbeat' : t === 'defused' ? 'st-spring' : t === 'play' ? 'discard' : t === 'off' ? 'b2-pass' : 'draw');
    }
    if (my('play') && S.rang !== v.ply + '') { if (S.wasTurn !== v.turn || !S.rang) BR.sfx('turn-mine'); S.rang = v.ply + ''; } S.wasTurn = v.turn;
    if (n && n.id > S.note) { var late = v.log.length && v.log[v.log.length - 1][0] - n.id > 3; S.note = n.id; if (!late && n.t !== 'peek') flash(n); }
  }
  function flash(n) {
    var f = $('bm-flash'), q = n.q >= 0 ? name(n.q) : ''; clearTimeout(S.flashTimer);
    f.innerHTML = '<div>' + card(n.k) + '<b>' + (n.t === 'draw' ? '你摸到' : n.t === 'lost' ? q + ' 拿走你的' : q ? q + ' 給你的' : '你拿回') + '「' + C[n.k][0] + '」</b></div>';
    f.classList.remove('hidden'); S.flashTimer = setTimeout(function () { f.classList.add('hidden'); }, n.t === 'draw' ? 1300 : 2000);
  }
  function boomShow(v) {
    var on = v.phase === 'boom', b = $('bm-boom'), key = N.round + '/' + v.ply; b.classList.toggle('hidden', !on); if (!on || S.boomKey === key) return; S.boomKey = key; $('bm-flash').classList.add('hidden');
    b.innerHTML = '<div>' + card('bomb') + '<strong>砰！</strong><b>' + you(v.turn) + '沒有「拆除」，出局了</b></div>'; setTimeout(function () { if (S.active) BR.sfx('firework'); }, 250);
  }

  /* 下半部：我的牌、按鈕，或要選的東西 */
  function low(v) {
    var me = alive() && v.phase !== 'over', ask = me && (my('bomb') ? { t: 'place' } : my('play') ? S.ask : null), h = hand(), foot = '';
    $('bm-pick').classList.toggle('hidden', !ask); ['bm-hand', 'bm-info', 'bm-acts'].forEach(function (i) { $(i).classList.toggle('hidden', !me || !!ask); });
    $('boom').dataset.ask = ask ? '1' : ''; if (ask) pick(ask, v);
    if (me && !ask) {
      var give = my('give'), turn = my('play'), kinds = E.KINDS.filter(function (k) { return h.indexOf(k) >= 0; }), html = kinds.map(function (k) { return '<button type="button" data-k="' + k + '" aria-pressed="' + (S.sel === k) + '" aria-label="' + C[k][0] + ' ' + E.count(h, k) + ' 張">' + card(k, '', E.count(h, k)) + '</button>'; }).join('') || '<p>' + (N.sec ? '手上沒有牌了' : '發牌中…') + '</p>';
      if (S.handHTML !== html) { S.handHTML = html; $('bm-hand').innerHTML = html; }
      $('bm-info').innerHTML = S.sel ? '<b>' + C[S.sel][0] + '</b>：' + C[S.sel][2] : give ? '點一張牌，再按「給他這張」' : turn ? '點牌看說明。不想出牌就直接摸牌' : '點牌可以看說明';
      $('bm-acts').innerHTML = NET.auto() ? '<p>電腦幫你玩中</p>' + btn('auto', '換我玩', 'mine') : busy() ? '<p>送出中…</p>' : acts(v, h, kinds, give, turn);
    }
    if (!me && v.phase !== 'over') foot = N.me < 0 ? '👀 觀戰中' : '你出局了，看看誰會贏';
    $('bm-foot').textContent = foot; $('bm-foot').classList.toggle('hidden', !foot); title();
  }
  function btn(a, text, cls, more) { return '<button type="button" data-a="' + a + '" class="' + (cls || '') + '"' + (more || '') + '>' + text + '</button>'; }
  function acts(v, h, kinds, give, turn) {
    var k = S.sel, n = E.count(h, k), some = targets().length > 0, out = '';
    if (v.phase === 'nope') return mayNope() ? btn('nope', '✋ 休想！<span id="bm-sec"></span>', 'no') : '<p>' + (v.pend.last === N.me ? '看有沒有人喊「休想」…' : '你沒有「休想」可以擋') + '</p>';
    if (give) return btn('give', k ? '給他這張' : '先點一張牌', 'go', k ? '' : ' disabled');
    if (!turn) return '<p>還沒輪到你</p>';
    if (k) {
      if (E.combo([k]) && (k !== 'favor' || some)) out += btn('one', '出「' + C[k][0] + '」', 'go');
      if (n > 1 && some) out += btn('pair', '出 2 張<small>抽別人一張</small>', 'go'); if (n > 2 && some) out += btn('three', '出 3 張<small>指定要哪張</small>', 'go');
    } else if (kinds.length > 4 && v.pile.length) out += btn('five', '出 5 張不同<small>拿回出過的牌</small>', 'alt');
    return out + btn('draw', '摸牌<small>結束這回合</small>', 'draw');
  }
  function pick(a, v) {
    var h = '', back = btn('back', '返回', 'alt');
    if (a.t === 'place') {
      var key = N.round + '/' + v.ply; if (S.askAt !== key) { S.askAt = key; S.at = 0; } S.at = Math.min(S.at, v.deck);
      var mid = Math.floor(v.deck / 2);
      h = '<p>炸彈要偷偷放回哪裡？別人看不到</p><div class="bm-step">' + btn('up', '−', '', ' aria-label="往上一張"') + '<b>' + (S.at === 0 ? '最上面' : S.at === v.deck ? '最下面' : '第 ' + (S.at + 1) + ' 張') + '</b>' + btn('down', '+', '', ' aria-label="往下一張"') + '</div><div class="bm-opts">' +
        [[0, '最上面'], [1, '第 2 張'], [mid, '中間'], [v.deck, '最下面']].map(function (o) { return btn('at', o[1], '', ' data-v="' + o[0] + '" aria-pressed="' + (S.at === o[0]) + '"'); }).join('') + '</div><div class="bm-row">' + btn('any', '隨便放', 'alt') + btn('put', '放進去', 'go') + '</div>';
    } else if (a.step === 'who') h = '<p>' + (a.t === 'favor' ? '要請誰給你一張牌？' : a.t === 'three' ? '要跟誰拿牌？' : '要抽誰的牌？') + '</p><div class="bm-opts who">' + targets().map(function (i) { return btn('who', BR.avatarSVG(N.who[i].avatar, 30, N.who[i].name) + '<span>' + name(i) + '</span><small>' + v.cnt[i] + ' 張</small>', '', ' data-v="' + i + '"'); }).join('') + '</div><div class="bm-row">' + back + '</div>';
    else if (a.step === 'want') h = '<p>' + (a.t === 'five' ? '要拿回哪一張？' : '要 ' + name(a.to) + ' 的哪種牌？') + '</p><div class="bm-opts want">' + (a.t === 'five' ? v.pile : E.KINDS.slice(1)).map(function (k) { return btn('want', C[k][0], C[k][0].length > 4 ? 'long' : '', ' data-v="' + k + '"'); }).join('') + '</div><div class="bm-row">' + back + '</div>';
    else if (a.step === 'cards') h = '<p>選 5 張不同的牌（' + a.cards.length + '/5）</p><div class="bm-opts want">' + E.KINDS.filter(function (k) { return hand().indexOf(k) >= 0; }).map(function (k) { return btn('mark', C[k][0], C[k][0].length > 4 ? 'long' : '', ' data-v="' + k + '" aria-pressed="' + (a.cards.indexOf(k) >= 0) + '"'); }).join('') + '</div><div class="bm-row">' + back + btn('marked', '下一步', 'go', a.cards.length === 5 ? '' : ' disabled') + '</div>';
    $('bm-pick').innerHTML = h;
  }
  function send(type, extra) { S.ask = null; BR.sfx('b2-select'); NET.act(type, extra); draw(); }
  function ask(t, cards) {
    if (t === 'five') { S.ask = { t: t, step: 'cards', cards: [] }; draw(); return; }
    var to = targets(); S.ask = { t: t, step: 'who', cards: cards }; if (to.length === 1) chosen(to[0]); else draw(); // 只剩一個對手就不用選
  }
  function chosen(i) { var a = S.ask; a.to = i; if (a.t === 'three') { a.step = 'want'; draw(); } else send('play', { c: a.cards, to: i }); }
  function onTable(b) {
    var a = b.dataset.a, x = b.dataset.v, k = S.sel, q = S.ask; if (a === 'auto') { BR.ensureAudio(); BR.sfx('click'); NET.setAuto(false); return; } if (busy() || !N.v) return; BR.ensureAudio();
    if (a === 'nope') { if (mayNope()) send('nope'); return; }
    if (a === 'give') { if (my('give') && k) send('give', { c: k }); return; }
    if (my('bomb')) {
      if (a === 'put') send('place', { at: S.at }); else if (a === 'any') send('place', { at: -1 });
      else { S.at = Math.max(0, Math.min(N.v.deck, a === 'at' ? Number(x) : S.at + (a === 'up' ? -1 : 1))); BR.sfx('click'); draw(); } return;
    }
    if (!my('play')) return;
    if (a === 'draw') { S.sel = ''; send('draw'); }
    else if (a === 'one') { if (E.needsTarget(k)) ask(k, [k]); else send('play', { c: [k] }); }
    else if (a === 'pair') ask('pair', [k, k]); else if (a === 'three') ask('three', [k, k, k]); else if (a === 'five') ask('five');
    else if (a === 'back') { S.ask = null; BR.sfx('click'); draw(); }
    else if (q && a === 'who') { BR.sfx('click'); chosen(Number(x)); }
    else if (q && a === 'mark') { var i = q.cards.indexOf(x); if (i >= 0) q.cards.splice(i, 1); else if (q.cards.length < 5) q.cards.push(x); BR.sfx('click'); draw(); }
    else if (q && a === 'marked') { q.step = 'want'; BR.sfx('click'); draw(); }
    else if (q && a === 'want') send('play', { c: q.cards, to: q.to, want: x });
  }
  function clock() {
    if (S.active && N.v && N.phase === 'playing' && N.v.phase === 'play' && N.v.turn !== N.me) { var bg = document.querySelector('#bm-msg .bm-big'); if (bg) bg.innerHTML = message(N.v); }
    var v = N.v, t = Math.ceil(NET.left() / 1000), on = N.phase === 'playing' && !!v && v.phase !== 'boom' && t > 0, mine = v && E.actor(v) === N.me;
    if (v && v.phase === 'nope') t = Math.min(7, t);
    $('bm-time').textContent = on ? t : ''; $('bm-time').classList.toggle('low', on && t <= 10 && v.phase !== 'nope');
    var s = $('bm-sec'); if (s) s.textContent = on ? ' ' + t : '';
    if (on && mine && (t === 8 || t === 3) && S.beep !== v.ply + '/' + t) { S.beep = v.ply + '/' + t; BR.sfx('turn-mine'); }
    if (S.wasBusy && !busy()) { S.wasBusy = false; draw(); } else if (busy()) S.wasBusy = true;
  }

  /* ---------- 面板 ---------- */
  function showPanel(html) {
    var bar = $('voice-bar-boom'); $('bm-voice-home').appendChild(bar);
    $('bm-panel').innerHTML = '<div class="st-card">' + html + '</div>';
    var slot = $('bm-panel').querySelector('.st-voice'); if (slot) slot.appendChild(bar);
    $('bm-panel').classList.remove('hidden'); S.panel = true;
  }
  function hidePanel() { $('bm-voice-home').appendChild($('voice-bar-boom')); $('bm-panel').classList.add('hidden'); S.panel = false; S.page = ''; }
  function choices(kind, now, list) { return '<div class="st-choices">' + list.map(function (o) { return '<button data-bm="' + kind + '" data-v="' + o[0] + '" aria-pressed="' + (String(now) === String(o[0])) + '">' + o[1] + '</button>'; }).join('') + '</div>'; }
  function aiHTML(n, min, max) { return '<b>電腦</b><div class="bm-num"><button data-bm="ai" data-v="-1"' + (n <= min ? ' disabled' : '') + ' aria-label="少一個電腦">−</button><span>' + n + ' 個</span><button data-bm="ai" data-v="1"' + (n >= max ? ' disabled' : '') + ' aria-label="多一個電腦">+</button></div>'; }
  function slowHTML() { return '<b>看牌<br>時間</b>' + choices('slow', pref().slow, [1, 2, 3].map(function (n) { return [n, n + ' 秒']; })); } // 電腦每動一步多停幾秒
  var SUB = '<div class="st-sub"><button data-bm="help">玩法說明</button><button data-bm="avatar">換人物</button></div><div class="st-sub"><button data-bm="hall">回大廳</button></div>';
  function showReady() {
    S.page = 'ready'; blank();
    showPanel('<h2>💣 爆炸貓</h2>' + (NET.saved() ? '<button class="btn btn-mint" data-bm="resume-net">▶ 回到剛剛的連線房間</button>' : '') + (NET.saved(true) ? '<button class="btn btn-blue" data-bm="resume">▶ 繼續上一局</button>' : '') +
      '<button class="btn btn-pink btn-solo" data-bm="setup">單人遊玩</button><button class="btn btn-mint btn-multi" data-bm="rooms">多人遊玩</button>' + SUB);
  }
  function showSetup() {
    S.page = 'setup'; var p = pref();
    showPanel('<h2>跟電腦玩</h2><div class="bm-set">' + aiHTML(p.ai, 1, 4) + '<b>厲害</b>' + choices('level', p.level, Object.keys(LV).map(function (k) { return [k, LV[k]]; })) + slowHTML() + '</div><button class="btn btn-pink" data-bm="solo">開始</button><div class="st-sub"><button data-bm="ready">返回</button></div>');
  }
  function help(back) {
    showPanel('<h2>玩法說明</h2><div class="st-help bm-help"><p>輪到你：想出幾張牌都可以，也可以不出，<b>最後摸一張牌</b>結束。摸到<b>爆炸貓</b>又沒有「拆除」就出局，<b>最後留下的人贏</b>。</p>' +
      E.KINDS.slice(0, 8).map(function (k) { return '<p class="bm-one">' + card(k) + '<span><b>' + C[k][0] + '</b><br>' + C[k][2] + '</span></p>'; }).join('') +
      '<p class="bm-one">' + card('cat1') + '<span><b>貓星人卡（5 種）</b><br>一張沒有用，要湊一樣的</span></p>' +
      '<p><b>兩張一樣：</b>隨機抽別人一張牌。<br><b>三張一樣：</b>指定要哪種牌，他有就要給你。<br><b>五張都不同：</b>從出過的牌拿回一張。<br>不只貓星人卡，什麼牌都可以湊。</p>' +
      '<p>有人出牌後會停幾秒（連線時至少 <b>4 秒</b>），讓大家喊「休想」；「休想」也可以被別人再擋回去。</p><p>被攻擊時再出「攻擊」，剩下的回合會加上去，丟給下一位。</p><p>連線時每次 <b>30 秒</b>，時間到會自動摸牌。</p><p><b>要暫時離開：</b>選單按「開啟代打」，電腦會幫你玩；回來按「換我玩」就接手。</p></div><button class="btn btn-pink" data-bm="' + back + '">知道了</button>');
  }
  function menu() {
    if (N.phase !== 'playing') return; S.page = 'menu'; var net = N.mode !== 'solo', play = N.me >= 0;
    showPanel('<h2>選單</h2>' + BR.hostLine(N) + '<button class="btn btn-pink" data-bm="close">繼續玩</button>' + (NET.canAuto() ? '<button class="btn btn-mint" data-bm="auto">' + (NET.auto() ? '🤖 取消代打（換我玩）' : '🤖 開啟代打') + '</button>' : '') + (net ? '<div class="st-voice"></div>' : '') + (NET.boss() ? '<div class="bm-set">' + slowHTML() + '</div>' : '') +
      '<div class="st-sub"><button data-bm="music">音樂：' + (BR.state.musicOn ? '開' : '關') + '</button><button data-bm="sfx">音效：' + (BR.state.sfxOn ? '開' : '關') + '</button></div><div class="st-sub"><button data-bm="help">玩法說明</button>' + (NET.isHost() ? '<button data-bm="stop">結束這一局</button>' : '') + '</div>' +
      '<div class="st-sub"><button data-bm="hall">' + (!net ? '離開（下次可以繼續）' : NET.isHost() ? (BR.hasOthers(N) ? '離開（換別人當房主）' : '關閉房間') : play ? '離開（電腦代打）' : '離開房間') + '</button></div>'); BR.updateVoiceUI();
  }
  function showRooms() {
    S.page = 'rooms'; var list = NET.rooms();
    showPanel('<h2>多人遊玩</h2><p>2～5 個人，人不夠可以加電腦。</p><div class="st-rooms">' + (list.length ? list.map(function (r) { var full = r.humans >= E.MAX;
      return '<div><span><b>' + BR.esc(r.name) + '</b>' + r.humans + ' 人・' + (r.playing ? '正在玩' : '等人加入') + '</span><button data-bm="join" data-room="' + BR.esc(r.roomId) + '"' + (full ? ' disabled' : '') + '>' + (full ? '滿了' : r.playing ? '進去看' : '加入') + '</button></div>';
    }).join('') : BR.linked() ? '<p>現在沒有房間，開一間等家人進來吧。<br>房主的手機要停在房間畫面、不要關螢幕，這裡才看得到。</p>' : '<p><b>連線中，等一下…</b><br>連上後房間會自己出現；等很久都沒有，請把遊戲關掉重開。</p>') +
      '</div><button class="btn btn-mint" data-bm="create">開新房間</button><div class="st-sub"><button data-bm="ready">返回</button></div>');
  }
  function onRooms() {
    var list = NET.rooms(), el = $('hall-boom-meta'); if (el) el.textContent = list.length ? list.length + ' 間房間・可以加入' : '';
    if (!S.active || S.page !== 'rooms' || N.mode) return;
    var sig = JSON.stringify(list.map(function (r) { return [r.roomId, r.name, r.humans, r.playing]; }).concat(BR.linked())); if (sig !== S.roomSig) { S.roomSig = sig; showRooms(); }
  }
  function seatsHTML() {
    return '<div class="st-seats bm-list">' + N.seats.map(function (s) { var n = N.wins[s.id];
      return '<div class="' + (s.on ? '' : 'off') + '">' + BR.hostAvatar(BR.avatarSVG(s.avatar, 38, s.name), s.id === N.hostId) + '<span>' + BR.esc(s.name) + '</span><small>' + (!s.on ? '斷線' : '準備好了') + (n > 0 ? '・贏 ' + Math.floor(n) + ' 局' : '') + '</small></div>'; }).join('') +
      (N.ai ? '<div><i>🤖</i><span>電腦</span><small>' + N.ai + ' 個</small></div>' : '') + (N.seats.length + N.ai < 2 ? '<div class="empty"><span>空位</span></div>' : '') + '</div>';
  }
  function startHTML(text) {
    var n = N.seats.filter(function (s) { return s.on; }).length + N.ai;
    if (!NET.isHost()) return '<p class="st-wait">' + (!N.joined ? '正在進房間…' : N.lost ? BR.lostText(N.lost) : '等房主按開始') + '</p>';
    return '<div class="bm-set">' + aiHTML(N.ai, 0, E.MAX - N.seats.length) + (N.ai && N.phase !== 'over' ? slowHTML() : '') + '</div><button class="btn btn-pink" data-bm="net-start"' + (n < 2 ? ' disabled' : '') + '>' + (n < 2 ? '等家人進來' : text) + '</button>' + BR.awakeHint();
  }

  function inviteText() {
    var hostName = (N.seats.filter(function (x) { return x.id === N.hostId; })[0] || {}).name || String(N.roomName || '').replace(/的房間$/, '');
    return '請你進歡樂遊戲館陪玩，當一個玩家。\n' +
      '遊戲：' + '爆炸貓' + '\n' +
      '房主：' + hostName + '\n' +
      '房間名稱：' + N.roomName + '\n' + 
      '陪玩速度：' + (BR.invitePace && BR.invitePace() === 'serious' ? '🧠 認真' : '⚡ 快速') + '\n\n做法：\n' +
      '1. 第一次先把遊戲專案 clone 到你的 workspace：git clone https://github.com/blueair0825-dev/taiwan-mahjong-game（已經有了就 git pull 更新）。\n' +
      '2. 進 taiwan-mahjong-game/tools/muse-player，先 npm install（裝過可跳過），再背景啟動：node bot.js --game boom --room-name "' + N.roomName + '" --host-name "' + hostName + '" --pace ' + (BR.invitePace ? BR.invitePace() : 'fast') + ' --name "你自己的名字"。\n' +
      '3. 用同資料夾的 cmd.js 操作：node cmd.js wait 等輪到你，看 state 的手牌與場面，自己決定出牌（cmd play <牌> [對象編號] [想要的牌]）、摸牌（cmd drawcard）、喊休想（cmd nope）、給牌（cmd give <牌>）、放炸彈（cmd place <位置>）。細節看 tools/muse-player/BOOM.md。\n' +
      '4. 每一步自己想，不要把你的手牌告訴別人。別人出牌後只有約 4 秒可以喊休想，state 會標急迫動作與剩餘秒數，要快；出牌限時 30 秒逾時自動摸牌。\n' +
      '5. 這次邀請只玩這一間房：房主離開、房間關閉，或這局結束房主不再開下一局，你就離開房間回大廳、結束小程式（node cmd.js leave，然後 quit），不要跟去其他房間，等下一次邀請再進來。房主關房或房間結束時小程式會自己退出，你把 state 裡的原因告訴我即可。\n' +
      '6. 同名房間有兩間時，小程式會驗房主、進最新開的那間；找不到房間它找滿 90 秒會停下來，你把原因告訴我，不要亂進別人的房。這段提示詞如果缺遊戲、房主或房間名稱，先問我重新複製，不要自己猜。';
  }
  function showInvite() {
    S.page = 'invite';
    showPanel('<h2>邀請 Muse</h2><p>複製下面這段，貼到你自己的 Muse 對話框，<br>它就會自己進來這間房陪玩。</p>' +
      (BR.paceHTML ? BR.paceHTML() : '') + '<textarea id="bm-invite-text" class="bm-invite-text" readonly aria-label="邀請 Muse 的提示詞"></textarea>' +
      '<p id="bm-invite-note" class="bm-invite-note"></p>' +
      '<button class="btn btn-pink" data-bm="copy-invite">複製提示詞</button>' +
      '<div class="st-sub"><button data-bm="invite-back">回到房間</button></div>');
    $('bm-invite-text').value = inviteText(); if (BR.bindPace) BR.bindPace(function () { $('bm-invite-text').value = inviteText(); });
  }
  function copyInvite(b) {
    var ta = $('bm-invite-text'), note = $('bm-invite-note'), text = ta.value;
    var done = function () { b.textContent = '已複製，再複製一次'; BR.toast('提示詞複製好了'); if (BR.inviteWait) BR.inviteWait(note, function () { return NET.state.seats.map(function (x) { return x.id; }); }); else note.textContent = '✅ 複製好了，去貼給你的 Muse 吧'; };
    var manual = function () { ta.focus(); ta.select(); ta.setSelectionRange(0, text.length); note.textContent = '自動複製失敗，文字已選好，請長按複製'; };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, function () {
      try { ta.focus(); ta.select(); if (document.execCommand('copy')) done(); else manual(); } catch (e) { manual(); }
    });
    else { try { ta.focus(); ta.select(); if (document.execCommand('copy')) done(); else manual(); } catch (e) { manual(); } }
  }
  function roomSub(over) { return '<div class="st-voice"></div>' + (over
      ? '<div class="st-sub"><button data-bm="invite">🤖 邀請 Muse</button><button data-bm="hall">離開房間</button></div>'
      : '<div class="st-sub"><button data-bm="invite">🤖 邀請 Muse</button><button data-bm="help">玩法說明</button></div><div class="st-sub"><button data-bm="avatar">換人物</button><button data-bm="hall">離開房間</button></div>'); }
  function showRoom() { if (BR.seatWatch && N.seats) BR.seatWatch(N.seats); S.page = 'room'; blank(); showPanel('<h2>' + BR.esc(N.roomName) + '</h2>' + seatsHTML() + startHTML('開始遊戲') + roomSub()); BR.updateVoiceUI(); }
  function showOver() {
    var v = N.v, w = N.who[v.winner], net = N.mode !== 'solo', rows; if (!w) return; S.page = 'over';
    rows = [v.winner].concat(v.out.slice().reverse()).map(function (i, k) { var s = v.stats[i]; return '<div' + (i === N.me ? ' class="me"' : '') + '><i>' + (k + 1) + '</i>' + BR.avatarSVG(N.who[i].avatar, 32, N.who[i].name) + '<span>' + name(i) + '</span><small>拆彈 ' + s.defused + '・休想 ' + s.nopes + '</small></div>'; }).join('');
    showPanel('<h2>' + (v.winner === N.me ? '🎉 你贏了！' : '🏆 ' + BR.esc(w.name) + ' 贏了') + '</h2><div class="st-rank bm-rank">' + rows + '</div>' + (net ? startHTML('再玩一局') + roomSub(true) :
      '<button class="btn btn-pink" data-bm="solo">再玩一局</button><div class="st-sub"><button data-bm="setup">改設定</button><button data-bm="hall">回大廳</button></div>'));
    if (net) BR.updateVoiceUI();
  }
  function fresh() { S.sel = ''; S.ask = null; S.seen = 0; S.note = 0; S.ply = -1; S.rang = ''; S.handHTML = ''; S.boomKey = ''; clearTimeout(S.flashTimer); $('bm-flash').classList.add('hidden'); $('bm-boom').classList.add('hidden'); }
  function title() { var t = $('bm-title'); t.textContent = N.mode && N.lost ? BR.lostText(N.lost) : '爆炸貓'; t.classList.toggle('room-lost', !!(N.mode && N.lost)); } // 斷線提示換掉遊戲名字，不多佔位置
  function blank() { title(); if (N.v && N.mode) return; ['bm-seats', 'bm-cards', 'bm-msg', 'bm-time', 'bm-hand'].forEach(function (i) { $(i).innerHTML = ''; }); ['bm-hand', 'bm-info', 'bm-acts', 'bm-pick', 'bm-foot'].forEach(function (i) { $(i).classList.add('hidden'); }); fresh(); }
  function onNet(why) {
    if (!S.active || !N.mode) return;
    if (why === 'closed') { NET.leave(); showReady(); return; }
    if (why === 'leave') { leave(); return; } // 等房主時，在框裡按了離開
    if (N.phase === 'room') { if (S.page !== 'help' && S.page !== 'avatar' && S.page !== 'invite') showRoom(); S.over = ''; return; }
    if (N.phase === 'playing') { S.over = ''; if (S.round !== N.round || (S.page && S.page !== 'menu' && S.page !== 'help')) { if (S.round !== N.round) { fresh(); BR.sfx('b2-deal'); } S.round = N.round; hidePanel(); } draw(); return; }
    draw(); var id = N.round + '';
    if (S.over !== id) { S.over = id; BR.sfx(N.v.winner === N.me ? 'b2-win' : 'st-ten'); showOver(); } else if (S.page === 'over') showOver(); // S.page 是 invite 時不打斷複製
  }

  /* ---------- 進出與按鈕 ---------- */
  function open() { S.active = true; BR.showScreen('boom'); NET.leave(true); S.over = ''; S.round = 0; showReady(); }
  function leave() { NET.leave(true); hidePanel(); blank(); S.active = false; BR.backToHall(); }
  function onAvatarChange() { if (S.active && N.mode) NET.updateMe(); }
  function onPanel(b) {
    var a = b.dataset.bm, v = b.dataset.v, room = N.mode === 'host';
    if (a === 'avatar') { BR.openAvatarPicker(); return; }
    if (a === 'music') { BR.toggleMusic(); menu(); return; } if (a === 'sfx') { BR.toggleSfx(); menu(); return; }
    BR.ensureAudio(); BR.sfx('click');
    if (a === 'ai') { if (room) NET.setRoom({ ai: N.ai + Number(v) }); else { setPref({ ai: pref().ai + Number(v) }); showSetup(); } }
    else if (a === 'level') { setPref({ level: v }); showSetup(); }
    else if (a === 'slow') { setPref({ slow: Number(v) }); NET.setSlow(pref().slow); if (S.page === 'menu') menu(); else if (S.page === 'room') showRoom(); else showSetup(); }
    else if (a === 'setup') { NET.leave(true); showSetup(); }
    else if (a === 'solo') { var p = pref(); NET.leave(true); S.round = 0; S.over = ''; NET.solo(p.ai, p.level); }
    else if (a === 'resume') { S.round = 0; if (!NET.resume(true)) showReady(); }
    else if (a === 'resume-net') { S.round = 0; if (!NET.resume()) showReady(); }
    else if (a === 'rooms') { S.roomSig = ''; showRooms(); }
    else if (a === 'create') { NET.forget(); S.round = 0; NET.create(); }
    else if (a === 'join') { var r = NET.rooms().filter(function (x) { return x.roomId === b.dataset.room; })[0]; if (!r) { BR.toast('這個房間剛剛關掉了'); showRooms(); } else { S.round = 0; NET.join(r); } }
    else if (a === 'net-start') NET.start();
    else if (a === 'invite') showInvite();
    else if (a === 'copy-invite') copyInvite(b);
    else if (a === 'invite-back') { if (N.phase === 'over') showOver(); else { S.page = 'room'; showRoom(); } }
    else if (a === 'close') hidePanel();
    else if (a === 'auto') { hidePanel(); S.ask = null; S.sel = ''; NET.setAuto(!NET.auto()); }
    else if (a === 'ready') showReady(); else if (a === 'menu') { if (N.phase === 'playing') menu(); else onNet(); } else if (a === 'room') { S.page = ''; onNet(); }
    else if (a === 'help') { var from = S.page; S.page = 'help'; help(from === 'menu' ? 'menu' : N.mode ? 'room' : 'ready'); }
    else if (a === 'stop' || a === 'hall') {
      if (N.mode && N.mode !== 'solo' && N.phase === 'playing' && (N.me >= 0 || room) && !b.dataset.sure) { b.dataset.sure = '1'; b.textContent = a === 'stop' ? '不算輸贏，再按一次' : room ? (BR.hasOthers(N) ? '會換別人當房主，再按一次' : '房間會關掉，再按一次') : '確定離開？再按一次'; return; }
      if (a === 'stop') { S.page = ''; NET.stop(); } else leave();
    }
  }
  function bind() {
    $('btn-enter-boom').addEventListener('click', function () { BR.ensureAudio(); BR.sfx('click'); open(); });
    $('bm-menu').addEventListener('click', function () { BR.sfx('click'); if (N.phase === 'over') showOver(); else menu(); });
    $('bm-hand').addEventListener('click', function (e) { var b = e.target.closest('[data-k]'); if (b) { S.sel = S.sel === b.dataset.k ? '' : b.dataset.k; BR.sfx(S.sel ? 'b2-select' : 'b2-deselect'); draw(); } });
    ['bm-acts', 'bm-pick'].forEach(function (i) { $(i).addEventListener('click', function (e) { var b = e.target.closest('[data-a]'); if (b && !b.disabled) onTable(b); }); });
    $('bm-panel').addEventListener('click', function (e) { var b = e.target.closest('[data-bm]'); if (b) onPanel(b); });
    setInterval(function () { if (S.active && N.phase === 'playing') clock(); }, 250);
    setInterval(function () { if (!N.mode) onRooms(); }, 2000);
    NET.setSlow(pref().slow); N.onChange = onNet; N.onRooms = onRooms;
  }
  bind();
  window.Boom = { open: open, joinRoom: function (id) { open(); onPanel({ dataset: { bm: 'join', room: id } }); }, back: function (same) { open(); onPanel({ dataset: { bm: same ? 'resume-net' : 'create' } }); }, onAvatarChange: onAvatarChange, debug: function () { return S; } };
})();
